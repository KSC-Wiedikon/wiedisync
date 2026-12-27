/**
 * Refuses `filter` / `sort` on private member columns.
 *
 * Directus checks a filter or sort path against the UNION of the caller's read
 * rows and then applies it to the raw column, so a field a member may read on
 * their own row only could still be used to narrow down everybody's rows. No
 * read hook can see that (the value is never returned), so the query is checked
 * before it runs. `items.query` carries the caller for REST, GraphQL, WebSocket
 * and update/delete by query alike.
 */
export const PRIVATE_MEMBER_FIELDS = new Set([
  'iban', 'ahv_number', 'email', 'vm_email', 'phone', 'birthdate',
  'address', 'postal_code', 'city', 'salutation',
  'nationality_codes', 'federation_of_origin', 'cantonal_school',
  'billing_name', 'billing_email', 'billing_address', 'billing_postal_code',
  'billing_city', 'billing_phone', 'billing_iban',
])

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v)

/** `year(birthdate)` → `birthdate` */
const bareField = (seg) => /^\w+\(\s*([^,)]+)/.exec(seg)?.[1].trim() ?? seg

/**
 * One step along a path. `collection` is null once it cannot be known
 * ($FOLLOW, many-to-any, an alias): from there every private name is refused.
 * An aliased name is checked both as written and as what it stands for.
 */
function step(idx, collection, seg, alias) {
  if (seg.startsWith('$FOLLOW') || seg.includes(':')) return { hit: false, next: null }
  const aliased = !!alias && Object.hasOwn(alias, seg)
  const names = aliased ? [bareField(seg), bareField(String(alias[seg]))] : [bareField(seg)]
  const hit = (collection === null || collection === 'members') && names.some((n) => PRIVATE_MEMBER_FIELDS.has(n))
  return { hit, next: collection === null || aliased ? null : idx.get(`${collection}.${names[0]}`) ?? null }
}

function pathHits(idx, collection, path, alias) {
  let coll = collection
  for (const seg of String(path).replace(/^-/, '').split('.')) {
    const { hit, next } = step(idx, coll, seg, alias)
    if (hit) return true
    coll = next
    alias = null
  }
  return false
}

function filterHits(idx, collection, filter, alias) {
  if (Array.isArray(filter)) return filter.some((f) => filterHits(idx, collection, f, alias))
  if (!isObject(filter)) return false
  return Object.entries(filter).some(([key, value]) => {
    // _and / _or / _some / _none stay on the same collection; a comparison
    // operator holds a scalar or a list of scalars, which end the walk.
    if (key.startsWith('_')) return filterHits(idx, collection, value, alias)
    if (pathHits(idx, collection, key, alias)) return true
    let coll = collection
    for (const seg of key.startsWith('$FOLLOW') ? [key] : key.split('.')) coll = step(idx, coll, seg, alias).next
    return filterHits(idx, coll, value, null)
  })
}

const sortHits = (idx, collection, sort, alias) =>
  (Array.isArray(sort) ? sort : sort ? String(sort).split(',') : [])
    .some((s) => pathHits(idx, collection, String(s).trim(), alias))

function deepHits(idx, collection, deep, alias) {
  if (!isObject(deep)) return false
  return Object.entries(deep).some(([key, value]) => {
    if (key.startsWith('_') || !isObject(value)) return false
    const { next } = step(idx, collection, key, alias)
    const childAlias = isObject(value._alias) ? value._alias : null
    return filterHits(idx, next, value._filter, childAlias)
      || sortHits(idx, next, value._sort, childAlias)
      || deepHits(idx, next, value, childAlias)
  })
}

/**
 * @param {Map<string, string>} idx  `collection.field` → related collection
 * @param {string} collection        root collection of the query
 * @param {object} query             sanitized Directus query
 * @returns {boolean} true when the query filters or sorts on a private member column
 */
export function usesPrivateMemberField(idx, collection, query) {
  if (!isObject(query)) return false
  const alias = isObject(query.alias) ? query.alias : null
  return filterHits(idx, collection, query.filter, alias)
    || sortHits(idx, collection, query.sort, alias)
    || deepHits(idx, collection, query.deep, alias)
}
