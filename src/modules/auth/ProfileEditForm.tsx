import { useMemo, useState, useRef } from 'react'
import ChangePasswordModal from './ChangePasswordModal'
import { useTranslation } from 'react-i18next'
import Modal from '@/components/Modal'
import { Button } from '@/components/ui/button'
import { FormInput, FormField } from '@/components/FormField'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import DatePicker from '@/components/ui/DatePicker'
import { Switch } from '@/components/ui/switch'
import { useAuth } from '../../hooks/useAuth'
import { getFileUrl } from '../../utils/fileUrl'
import { downscaleImage } from '../../utils/imageResize'
import { coercePositions, getPositionI18nKey, getSelectablePositions } from '../../utils/memberPositions'
import { backendLangToI18n } from '../../utils/languageMap'
import { asObj, relId, memberName } from '../../utils/relations'
import { normalizePhone, normalizeAhv } from '../../utils/contact'
import { normalizeIban, isValidIban } from '../../utils/iban'
import { type BackendLanguage } from '../../i18n/languageConfig'
import LanguageSelect from '@/components/LanguageSelect'
import SearchableSelect from '@/components/ui/SearchableSelect'
import CountryMultiSelect from '@/components/CountryMultiSelect'
import {
  countryNameDe,
  parseCountryCodes, serializeCountryCodes,
} from '../../utils/countries'
import { federationOptions } from '../../utils/federations'
import {
  TRAINER_LICENCE_CODES, TRAINER_LICENCE_CODES_BY_SPORT, TRAINER_LICENCE_I18N_KEYS,
  parseTrainerLicences, serializeTrainerLicences, type TrainerLicence,
} from '../../utils/trainerLicences'
import { CheckIcon, ChevronDown, Info, Lock } from 'lucide-react'
import IconButton from '@/components/IconButton'
import { toast } from 'sonner'
import { logActivity } from '../../utils/logActivity'
import { KANTONSSCHULEN, KANTONSSCHULE_NONE, kantonsschuleLabel } from '../../utils/kantonsschulen'
import type { MemberPosition } from '../../types'
import { client, fetchAllItems, kscwApi, updateRecord, uploadFile } from '../../lib/api'
import { hasApiErrorCode } from '../../lib/apiErrorCode'
import { feeCategoryLabel } from '@member-values'


interface ProfileEditFormProps {
  /** Called after a successful save. */
  onSaved: () => void
  /** Called when the user cancels / skips without saving. Omit for a hard gate: the cancel/skip button is not rendered and saving is the only way out. */
  onCancel?: () => void
  /** Onboarding/first-run mode: hides the privacy/password/read-only sections, keeps the ClubDesk contact block expanded, and swaps the footer buttons. */
  onboarding?: boolean
  /**
   * Annual pre-licence data check (migration 270). Deliberately NOT a variant of
   * `onboarding`: that mode hides the read-only ClubDesk block, and the fee
   * category and licence living in there are precisely what this campaign asks
   * people to look at. So verify mode is the FULL form plus a banner, and
   * saving additionally stamps `profile_verified_at`.
   */
  verify?: boolean
  /** Rendered between the last form section and the Cancel/Save row — e.g. the identity-document card on /profile/edit. Not shown in onboarding call-sites (they simply don't pass it). */
  beforeActions?: React.ReactNode
}

/** The member fields the shirt-number conflict check reads off a `member_teams` row. */
type ConflictMember = { number?: number; first_name?: string; last_name?: string }
/** `member_teams` row as returned here: `member` may be an expanded object or a raw id. */
type TeammateRow = { member: ConflictMember | string | number | null }

/**
 * The profile-edit form body. Rendered inside `ProfileEditModal` (a `Modal`
 * wrapper still used for the onboarding call-sites) and standalone on the
 * `/profile/edit` subpage. All modal-specific chrome (the `Modal` wrapper, the
 * open/close-driven re-seed) lives with the caller — this component just seeds
 * from `user` on mount / when the member record changes identity.
 */
export default function ProfileEditForm({ onSaved, onCancel, onboarding, verify, beforeActions }: ProfileEditFormProps) {
  const { user, primarySport, playerSport, memberTeamNames, coachTeamNames, refreshUser } = useAuth()
  // Every team the member is on: player rows first, then staff-only (coach /
  // TR) teams — a coach who doesn't play has no member_teams row.
  const allTeamNames = useMemo(
    () => [...new Set([...memberTeamNames, ...coachTeamNames])],
    [memberTeamNames, coachTeamNames],
  )
  const { t, i18n } = useTranslation('auth')
  const { t: tc } = useTranslation('common')
  const { t: tt } = useTranslation('teams')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [nickname, setNickname] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [number, setNumber] = useState<number>(0)
  const [birthdate, setBirthdate] = useState('')
  const [hidePhone, setHidePhone] = useState(false)
  const [hideEmail, setHideEmail] = useState(false)
  const [birthdateVisibility, setBirthdateVisibility] = useState<'full' | 'year_only' | 'hidden'>('full')
  const [language, setLanguage] = useState<BackendLanguage>('german')
  const [websiteVisible, setWebsiteVisible] = useState(true)
  const [websiteNamePrivate, setWebsiteNamePrivate] = useState(false)
  const [infoOpen, setInfoOpen] = useState(false)
  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const [photoPreview, setPhotoPreview] = useState<string | null>(null)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [selectedPositions, setSelectedPositions] = useState<MemberPosition[]>([])
  const [positionDropdownOpen, setPositionDropdownOpen] = useState(false)
  // Coaching education (migration 274). Multi-select: J+S is a separate track
  // from the C/B/A ladder, so holding both is normal.
  const [trainerLicences, setTrainerLicences] = useState<TrainerLicence[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({})
  const [resetSent, setResetSent] = useState(false)
  const [changePwOpen, setChangePwOpen] = useState(false)
  const [resetLoading, setResetLoading] = useState(false)

  // ClubDesk fields
  const [anrede, setAnrede] = useState('')
  const [adresse, setAdresse] = useState('')
  const [plz, setPlz] = useState('')
  const [ort, setOrt] = useState('')
  // Nationality is stored as ordered ISO 3166-1 alpha-2 codes (migration 223,
  // `members.nationality_codes`); the first one is primary and is what ClubDesk
  // receives.
  const [nationalityCodes, setNationalityCodes] = useState<string[]>([])
  const [federationOfOrigin, setFederationOfOrigin] = useState('')
  const [kantonsschule, setKantonsschule] = useState('')
  const [sex, setSex] = useState('')
  const [ahvNummer, setAhvNummer] = useState('')
  const [iban, setIban] = useState('')
  const [clubdeskOpen, setClubdeskOpen] = useState(false)

  // Seed every field from `user` on first render and whenever the member record
  // changes identity (e.g. `refreshUser()` after save, or an onboarding modal
  // that stays mounted while the user is fetched). Done as a render-phase state
  // adjustment (React's sanctioned replacement for a synchronous setState inside
  // an effect, react-hooks/set-state-in-effect): the sentinel starts at `null`
  // so a form that mounts with `user` already present seeds itself immediately —
  // both the standalone page and a modal that mounts already open.
  const [seededUser, setSeededUser] = useState<typeof user>(null)
  if (seededUser !== user) {
    setSeededUser(user)
    if (user) {
      setFirstName(user.first_name ?? '')
      setLastName(user.last_name ?? '')
      setNickname(user.nickname ?? '')
      setEmail(user.email ?? '')
      setPhone(user.phone ?? '')
      setNumber(user.number ?? 0)
      setBirthdate(user.birthdate ? user.birthdate.slice(0, 10) : '')
      setHidePhone(user.hide_phone ?? false)
      setHideEmail(user.hide_email ?? false)
      setWebsiteVisible(user.website_visible ?? true)
      setWebsiteNamePrivate(user.website_name_private ?? false)
      setBirthdateVisibility((user.birthdate_visibility as 'full' | 'year_only' | 'hidden') || 'hidden')
      setLanguage((user.language as BackendLanguage) || 'german')
      setSelectedPositions(coercePositions(user.position))
      setPositionDropdownOpen(false)
      setTrainerLicences(parseTrainerLicences(user.trainer_licences))
      setPhotoFile(null)
      setPhotoPreview(null)
      setError('')
      setResetSent(false)
      setResetLoading(false)
      // ClubDesk fields
      setAnrede(user.salutation ?? '')
      setAdresse(user.address ?? '')
      setPlz(user.postal_code ?? '')
      setOrt(user.city ?? '')
      setNationalityCodes(storedNationalityCodes())
      setFederationOfOrigin(user.federation_of_origin ?? '')
      setKantonsschule(user.cantonal_school ?? '')
      setSex(user.sex ?? '')
      setAhvNummer(user.ahv_number ?? '')
      setIban(user.iban ?? '')
      setClubdeskOpen(false)
    }
  }

  /**
   * Federation-of-origin options: the plain country list, no "none" entry.
   * A member who has never held a licence anywhere is not federation-less —
   * their first licence is issued by Swiss Volley / Swiss Basketball, so the
   * answer is Switzerland (migration 342 retired the 'NONE' sentinel).
   */
  // Labelled with the federation for the member's sport ("FIPAV (Italy)") rather
  // than the bare country — the question asks which BODY licensed them, and the
  // answer differs by sport. `both` (or no sport) has no single right federation,
  // so those members see plain country names. PLAYER sport, not primarySport: a
  // volleyball player who also coaches a basketball team was licenced as a
  // volleyball player, and primarySport would read 'both' for them.
  const fedSport = playerSport === 'volleyball' || playerSport === 'basketball' ? playerSport : undefined
  const fedOptions = federationOptions(fedSport)
  // Coaching ladders follow the sports the member is on a team in at all
  // (played OR coached) — a coach's grade belongs to the sport they coach.
  const coachLicenceSport = primarySport === 'volleyball' || primarySport === 'basketball' ? primarySport : undefined


  /**
   * The Zurich Kantonsschulen, mirroring the signup form and the explorer's own
   * list (memberFieldOptions.ts). A SearchableSelect rather than a plain one:
   * 27 entries is past the point where scanning beats typing.
   *
   * ⚠ Suggestions, not a gate — there is deliberately no CHECK behind the
   * column (migration 315) because this list lives on the public website and
   * changes when a school is renamed or split. An existing off-list value is
   * kept as an option so a member is never forced to overwrite it to save.
   */
  const kantonsschuleOptions = useMemo(() => {
    const base = [
      { value: '', label: t('kantonsschuleUnset') },
      { value: KANTONSSCHULE_NONE, label: t('kantonsschuleNo') },
      ...KANTONSSCHULEN.map((v) => ({ value: v, label: kantonsschuleLabel(v) })),
    ]
    const stored = user?.cantonal_school
    if (stored && !base.some((o) => o.value === stored)) base.push({ value: stored, label: stored })
    return base
  }, [t, user?.cantonal_school])
  /**
   * Coaching-qualification chips, narrowed to the member's own sport: the C/B/A
   * rungs are Swiss Volley's and T1/T2/T3 are Swiss Basketball's (migration 281),
   * so offering all six to everyone invites a volleyball coach to claim a
   * basketball grade. J+S is federal and always offered. `both`/no sport sees
   * every rung — there is no single right ladder for them.
   *
   * ⚠ Union with what the member ALREADY holds. Filtering is presentation only;
   * a stored code that falls outside the current sport (a coach who switched
   * sport, or an import) must still render, or the chip row would silently hide
   * a value the member cannot then see or clear.
   */
  const trainerLicenceOptions = TRAINER_LICENCE_CODES.filter(
    (code) =>
      !coachLicenceSport ||
      code === 'JS' ||
      TRAINER_LICENCE_CODES_BY_SPORT[coachLicenceSport].includes(code) ||
      trainerLicences.includes(code),
  )

  /**
   * The member's STORED nationality as codes. Seeds the picker and anchors the
   * ClubDesk diff, so an untouched field can never diff against itself.
   */
  function storedNationalityCodes(): string[] {
    return parseCountryCodes(user?.nationality_codes)
  }

  // Photo errors get a toast as well as `error`: the error line renders at the
  // very bottom of this form, hundreds of pixels below the photo control, so on
  // its own it reads as "clicking Open did nothing".
  function photoError(msg: string) {
    setError(msg)
    toast.error(msg)
  }

  async function handlePhotoChange(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0]
    // Reset the input so re-picking the SAME file fires `change` again — after a
    // rejection the retry would otherwise be a second silent no-op.
    e.target.value = ''
    if (!picked) return

    // Shrink before validating: a 5.8 MB camera export is an ordinary profile
    // photo, and this control's 5 MB cap used to reject it outright.
    setPhotoBusy(true)
    let file: File
    try {
      file = await downscaleImage(picked)
    } finally {
      setPhotoBusy(false)
    }

    const validTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
    if (!validTypes.includes(file.type)) {
      photoError(t('invalidImageType'))
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      photoError(t('fileTooLarge'))
      return
    }
    setError('')
    setPhotoFile(file)
    // Release the previous pick's object URL — an un-revoked one pins the whole
    // bitmap in memory for the life of the document.
    if (photoPreview) URL.revokeObjectURL(photoPreview)
    setPhotoPreview(URL.createObjectURL(file))
  }

  function handleLanguageChange(val: BackendLanguage) {
    setLanguage(val)
    // Immediately preview the chosen language in the UI
    i18n.changeLanguage(backendLangToI18n(val))
  }

  async function handlePasswordReset() {
    if (!user?.email) return
    setResetLoading(true)
    try {
      await kscwApi('/password-request', { method: 'POST', body: { email: user.email } })
      setResetSent(true)
    } catch {
      setError(t('errorSaving'))
    } finally {
      setResetLoading(false)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!user) return
    setError('')
    setLoading(true)

    try {
      // First name, last name and email are mandatory — never let a member
      // blank them out (an empty email wipes their only contact channel and
      // breaks notifications / ClubDesk sync). `required` on the inputs blocks
      // empty submits; this also rejects whitespace-only and bad email formats.
      const fn = firstName.trim()
      const ln = lastName.trim()
      const em = email.trim()
      if (!fn || !ln || !em) {
        setError(t('requiredProfileFields'))
        setLoading(false)
        return
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
        setError(t('invalidEmail'))
        setLoading(false)
        return
      }

      // Canonicalize phone + AHV (src/utils/contact.ts — same rules as the
      // registration backend), so members.phone/ahv_nummer only ever hold the
      // canonical formats both databases converge on.
      const phoneNorm = normalizePhone(phone)
      if (!phoneNorm.ok) {
        setError(t('invalidPhoneFormat'))
        setLoading(false)
        return
      }
      const phoneCanonical = phoneNorm.value ?? ''
      const ahvNorm = normalizeAhv(ahvNummer)
      if (!ahvNorm.ok) {
        setError(t('invalidAhvFormat'))
        setLoading(false)
        return
      }
      const ahvCanonical = ahvNorm.value ?? ''

      // IBAN is optional; when provided it must pass the ISO 13616 checksum.
      // Stored normalised (uppercase, no spaces), same canonical form the
      // Finance payout card and reimbursement upload use.
      const ibanTrimmed = iban.trim()
      let ibanCanonical = ''
      if (ibanTrimmed) {
        if (!isValidIban(ibanTrimmed)) {
          setError(t('invalidIban'))
          setLoading(false)
          return
        }
        ibanCanonical = normalizeIban(ibanTrimmed)
      }

      // Core contact set — required in every mode (2026-07-28): the club
      // register needs these, and clearing one later would only re-trigger the
      // Layout onboarding gate on the next load. Checked after the phone
      // normalization so a malformed phone gets its specific error first.
      if (!phoneCanonical || !birthdate || !adresse.trim() || !plz.trim()
        || !ort.trim() || nationalityCodes.length === 0) {
        setClubdeskOpen(true) // the missing field may sit in the collapsed section
        setError(t('coreContactRequired'))
        setLoading(false)
        return
      }

      // Check for duplicate number in the same team(s)
      if (number > 0 && number !== user.number) {
        const myTeams = await fetchAllItems('member_teams', {
          // Active teams only — an archived prior-season membership would raise
          // a false "number taken" against a last-season teammate. Gated on the
          // team rather than member_teams.season: the season stamp is uncoupled
          // from the rollover, so it could empty `teamIds` for a player who DOES
          // have teammates, and the `length > 0` guard below then skipped the
          // check silently and let two players save the same number. With an
          // active-team gate an empty list really does mean "no teammates".
          filter: { member: { _eq: user.id }, team: { active: { _eq: true } } },
        })
        const teamIds = myTeams.map((mt) => relId(mt.team))
        if (teamIds.length > 0) {
          const teammates = await fetchAllItems<TeammateRow>('member_teams', {
            filter: { _and: [{ team: { _in: teamIds } }, { member: { _neq: user.id } }] },
          })
          const conflict = teammates.find(
            (mt) => asObj<ConflictMember>(mt.member)?.number === number
          )
          if (conflict) {
            const conflictMember = asObj<ConflictMember>(conflict.member)
            const conflictName = memberName(conflictMember) || '?'
            setError(t('numberTaken', { name: conflictName }))
            setLoading(false)
            return
          }
        }
      }

      const payload: Record<string, unknown> = {
        first_name: fn,
        last_name: ln,
        nickname: nickname.trim(),
        email: em,
        phone: phoneCanonical,
        number,
        hide_phone: hidePhone,
        hide_email: hideEmail,
        birthdate_visibility: birthdateVisibility,
        website_visible: websiteVisible,
        website_name_private: websiteNamePrivate,
        language,
        position: selectedPositions.length > 0 ? selectedPositions : ['other'],
        // Coaching education (migration 274). wiedisync-owned, and pushed to
        // ClubDesk's "Trainer Lizenz" free-text column (migration 275) — so it
        // also rides the ClubDesk diff below.
        trainer_licences: serializeTrainerLicences(trainerLicences),
      }
      if (birthdate) {
        payload.birthdate = birthdate
      }

      // Validate PLZ if provided
      if (plz && (!/^\d{4}$/.test(plz) || parseInt(plz) < 1000)) {
        setError(t('invalidPlz'))
        setLoading(false)
        return
      }

      // ClubDesk fields
      payload.salutation = anrede
      payload.address = adresse.trim()
      payload.postal_code = plz.trim()
      payload.city = ort.trim()
      // Codes only — the ClubDesk push sends the German name of the first
      // code, computed server-side (migration 418).
      payload.nationality_codes = serializeCountryCodes(nationalityCodes)
      payload.federation_of_origin = federationOfOrigin || null
      // ⚠ Written to `members` and NOWHERE else. Unlike everything around it in
      // this block, the Kantonsschule is NOT a ClubDesk column (the register has
      // no field for it), so it must never join the /clubdesk-update diff below —
      // it would put a header in the push CSV that the register cannot receive.
      payload.cantonal_school = kantonsschule || null
      payload.sex = sex
      payload.ahv_number = ahvCanonical
      payload.iban = ibanCanonical
      // Typing your own IBAN in the profile counts as confirming it — clears the
      // Finance "please confirm your IBAN" prompt (the iban_confirmed flow from
      // migration 136, which exists for ClubDesk-backfilled IBANs).
      if (ibanCanonical) payload.iban_confirmed = true

      // Annual pre-licence data check (migration 270). Stamped only from the
      // gate itself: a routine profile edit is not the same statement as "I
      // have read every field and they are all correct", and treating it as one
      // would let the campaign report people as checked who never were.
      if (verify) payload.profile_verified_at = new Date().toISOString()

      // Upload the photo to /files first (multipart), then set the FK in the
      // plain-JSON payload. Passing FormData straight to updateRecord() is a
      // silent no-op: the Directus SDK's updateItem JSON.stringifies the body,
      // and JSON.stringify(FormData) === '{}' → empty PATCH that "succeeds"
      // but saves nothing. File fields must go through POST /files.
      if (photoFile) {
        const { id: fileId } = await uploadFile(photoFile)
        payload.photo = fileId
      }
      await updateRecord('members', user.id, payload)
      logActivity('update', 'members', user.id, { first_name: fn, last_name: ln, nickname: nickname.trim(), phone, language, position: selectedPositions })
      // Detect ClubDesk field changes and notify admin
      const clubdeskFields = {
        first_name: { old: user.first_name, new: fn },
        last_name: { old: user.last_name, new: ln },
        email: { old: user.email, new: em },
        phone: { old: user.phone, new: phoneCanonical },
        birthdate: { old: user.birthdate?.slice(0, 10) || '', new: birthdate },
        salutation: { old: user.salutation || '', new: anrede },
        address: { old: user.address || '', new: adresse },
        postal_code: { old: user.postal_code || '', new: plz },
        city: { old: user.city || '', new: ort },
        // The coded fields diff — and travel — as CODES, never as labels. The
        // admin email renders them server-side in the READER's language (an
        // English-speaking admin used to read "Schweiz"), and a label diff also
        // compared apples to pears: the old side listed every nationality while
        // the server rebuilt the new side from the German primary-only mirror,
        // so an unchanged "DE,CH" reported as "Deutschland, Schweiz → Deutschland".
        nationality_codes: {
          old: serializeCountryCodes(storedNationalityCodes()) ?? '',
          new: serializeCountryCodes(nationalityCodes) ?? '',
        },
        federation_of_origin: {
          old: user.federation_of_origin ?? '',
          new: federationOfOrigin,
        },
        // Coaching education — diffed as CODES for the same reason as the two
        // fields above: the endpoint renders them twice server-side (ClubDesk's
        // "J+S, B" for the register, the reader's language for the admin email).
        // ⚠ Must stay in step with the EDITABLE set in clubdesk-update.js — a
        // field diffed here but missing there makes a change to ONLY this field
        // return 400 "No editable fields to update".
        trainer_licences: {
          old: serializeTrainerLicences(parseTrainerLicences(user.trainer_licences)) ?? '',
          new: serializeTrainerLicences(trainerLicences) ?? '',
        },
        sex: { old: user.sex || '', new: sex },
        // ⚠ `ahv_nummer` and `iban` are deliberately NOT diffed here, even though
        // both ARE pushed to ClubDesk (CD_PUSH_CONTACT_HEADERS). They reach the
        // register through the members.update hook, which flags
        // `clubdesk_push_pending` on the write above — /clubdesk-update refuses
        // them by design (they are ClubDesk-authoritative and must not travel in
        // a member-triggered CSV), so listing them here only meant that a member
        // changing ONLY their AHV number or IBAN sent a change set the endpoint
        // dropped to nothing and got `400 No editable fields to update` — an
        // error toast on a save that had in fact succeeded and had already been
        // queued for the push. Keep the rest of this object in step with the
        // EDITABLE set in clubdesk-update.js.
      }
      // Normalize before diffing — `undefined`/`null`/`''`/whitespace must all
      // compare equal, otherwise an empty optional field (e.g. phone) emits a
      // bogus "— → —" change row in the admin ClubDesk email.
      const norm = (v: unknown) => String(v ?? '').trim()
      const changes = Object.entries(clubdeskFields)
        .filter(([, v]) => norm(v.old) !== norm(v.new))
        .map(([field, v]) => ({ field, old_value: norm(v.old), new_value: norm(v.new) }))

      if (changes.length > 0) {
        // Fire-and-forget — don't block modal close for the email
        kscwApi('/clubdesk-update', {
          method: 'POST',
          body: {
            member_id: user.id,
            changes,
            current_data: {
              salutation: anrede, first_name: fn, last_name: ln,
              email: em, phone, address: adresse, postal_code: plz, city: ort,
              birthdate, sex, ahv_number: ahvNummer,
              // ClubDesk's picklists take the German name of the first code.
              nationality: countryNameDe(nationalityCodes[0]),
              federation_of_origin: federationOfOrigin,
              cantonal_school: kantonsschule || null,
            },
          },
        })
          .then(() => toast.success(t('clubdeskUpdateSent')))
          .catch(() => console.warn('ClubDesk update email failed'))
      }
      // Persist language to localStorage
      localStorage.setItem('wiedisync-lang', backendLangToI18n(language))
      await client.refresh()
      // Re-fetch the member so the new photo / edited fields show without a
      // full page reload.
      await refreshUser()
      onSaved()
    } catch (err) {
      // The photo reference guard (kscw-hooks, audit 2026-09-28 F01).
      setError(hasApiErrorCode(err, 'FILE_NOT_YOURS') ? tc('fileNotYours') : t('errorSaving'))
    } finally {
      setLoading(false)
    }
  }

  if (!user) return null

  const initials = `${firstName?.[0] ?? ''}${lastName?.[0] ?? ''}`.toUpperCase()
  const currentPhoto = photoPreview
    ?? (user.photo ? getFileUrl('members', user.id, user.photo) : null)
  // In onboarding mode, data is pre-populated if the member was imported from Clubdesk

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Onboarding subtitle */}
      {onboarding && (
        <p className="text-sm text-muted-foreground">
          {t('onboardingSubtitle')}
        </p>
      )}

      {/* Pre-licence data check (migration 270). Says what to look at AND what
          to do about the fields the member cannot change themselves — without
          that second half the greyed-out fee category just reads as a bug. */}
      {verify && (
        <div className="rounded-xl border border-brand-200 bg-brand-50 p-3 text-sm leading-relaxed text-brand-900 dark:border-brand-800 dark:bg-brand-900/30 dark:text-brand-100">
          <p className="font-medium">{t('verifyTitle')}</p>
          <p className="mt-1">{t('verifyBody')}</p>
          <p className="mt-1">{t('verifyReadOnly')}</p>
          <p className="mt-1 text-xs">{t('verifyMinors')}</p>
        </div>
      )}

      {/* Language selector */}
      <FormField label={`${t('language')}${onboarding ? ' *' : ''}`}>
        <LanguageSelect value={language} onChange={handleLanguageChange} />
      </FormField>

      {/* Photo */}
      <div className="flex items-center gap-4">
        {currentPhoto ? (
          <img
            src={currentPhoto}
            alt=""
            className="h-16 w-16 shrink-0 rounded-full object-cover"
          />
        ) : (
          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-muted text-lg font-bold text-muted-foreground">
            {initials}
          </div>
        )}
        <div className="space-y-2">
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={photoBusy}
              onClick={() => fileInputRef.current?.click()}
            >
              {photoBusy ? t('preparingPhoto') : t('changePhoto')}
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handlePhotoChange}
              className="hidden"
            />
          </div>
          <div className="flex items-center gap-2">
            <Switch
              checked={websiteVisible}
              onCheckedChange={setWebsiteVisible}
              id="website-visible"
            />
            <label htmlFor="website-visible" className="cursor-pointer text-sm text-foreground/85">
              {t('websiteVisible')}
            </label>
            <IconButton
              type="button"
              size="sm"
              label={t('websiteVisible')}
              onClick={() => setInfoOpen(true)}
              className="shrink-0 rounded-full text-muted-foreground"
            >
              <Info />
            </IconButton>
          </div>
        </div>
      </div>

      {/* Website visibility info modal */}
      <Modal open={infoOpen} onClose={() => setInfoOpen(false)} title={t('websiteVisible')} size="sm">
        <p className="text-sm text-muted-foreground">{t('websiteVisibleInfo')}</p>
        <div className="mt-4 flex justify-end">
          <Button type="button" size="sm" onClick={() => setInfoOpen(false)}>OK</Button>
        </div>
      </Modal>

      <div className="grid grid-cols-1 gap-4">
        <FormInput
          label={`${t('firstName')}${onboarding ? ' *' : ''}`}
          type="text"
          value={firstName}
          onChange={(e) => setFirstName(e.target.value)}
          required
        />
        <FormInput
          label={`${t('lastName')}${onboarding ? ' *' : ''}`}
          type="text"
          value={lastName}
          onChange={(e) => setLastName(e.target.value)}
          required
        />
      </div>

      <FormInput
        label={`${t('nickname')} ${t('optionalSuffix')}`}
        type="text"
        value={nickname}
        onChange={(e) => setNickname(e.target.value)}
        helperText={t('nicknameHint')}
      />

      <FormInput
        label={t('email')}
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
      />

      <FormInput
        label={`${t('phone')}${onboarding ? ' *' : ''}`}
        type="tel"
        value={phone}
        onChange={(e) => { setPhone(e.target.value); setFieldErr((p) => ({ ...p, phone: '' })) }}
        aria-invalid={fieldErr.phone ? true : undefined}
        autoComplete="tel"
        onBlur={() => setFieldErr((p) => ({ ...p, phone: !phone.trim() || normalizePhone(phone).ok ? '' : t('invalidPhoneFormat') }))}
        error={fieldErr.phone}
        placeholder="+41 79 123 45 67"
        required
      />

      <div className="grid grid-cols-1 gap-4">
        <FormInput
          label={`${t('number')} ${t('optionalSuffix')}`}
          type="number"
          min={0}
          max={99}
          value={number || ''}
          onChange={(e) => setNumber(parseInt(e.target.value) || 0)}
          placeholder="#"
        />
        <DatePicker
          label={`${t('birthdate')}${onboarding ? ' *' : ''}`}
          value={birthdate}
          onChange={setBirthdate}
          required
        />
      </div>

      {/* Position (checkbox dropdown) */}
      <FormField label={`${t('position')} ${t('optionalSuffix')}`}>
        <div
          className="relative"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && positionDropdownOpen) {
              e.stopPropagation()
              setPositionDropdownOpen(false)
            }
          }}
        >
          <button
            type="button"
            onClick={() => setPositionDropdownOpen(!positionDropdownOpen)}
            aria-haspopup="listbox"
            aria-expanded={positionDropdownOpen}
            aria-label={t('position')}
            className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border border-input bg-card px-3 py-2 text-left text-sm sm:min-h-9 sm:py-1.5 text-foreground transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-input/20"
          >
            <span className={`min-w-0 break-words ${selectedPositions.length === 0 ? 'text-muted-foreground/70' : ''}`}>
              {selectedPositions.length > 0
                ? selectedPositions.map((p) => (getPositionI18nKey(p) ? tt(getPositionI18nKey(p)!) : p)).join(', ')
                : '—'}
            </span>
            <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground/80 transition-transform ${positionDropdownOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {positionDropdownOpen && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setPositionDropdownOpen(false)} />
              <div
                role="listbox"
                aria-multiselectable="true"
                aria-label={t('position')}
                className="absolute left-0 z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-xl"
              >
                {getSelectablePositions(
                  playerSport === 'both' ? undefined : playerSport,
                  selectedPositions,
                ).map((p) => {
                  const active = selectedPositions.includes(p)
                  return (
                    <button
                      key={p}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => {
                        setSelectedPositions((prev) =>
                          active ? prev.filter((pos) => pos !== p) : [...prev, p],
                        )
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-foreground/85 hover:bg-accent"
                    >
                      <span className={`flex size-4 shrink-0 items-center justify-center rounded-[4px] border ${active ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-background dark:bg-input/30'}`}>
                        {active && <CheckIcon className="size-3.5" />}
                      </span>
                      {getPositionI18nKey(p) ? tt(getPositionI18nKey(p)!) : p}
                    </button>
                  )
                })}
              </div>
            </>
          )}
        </div>
      </FormField>

      {/* ClubDesk personal data — in onboarding the block is always expanded
          (not collapsible): address + nationality are part of the required
          core contact set, so hiding them would make the gate unpassable. */}
      <div className="rounded-xl border border-hairline">
        <button
          type="button"
          onClick={() => !onboarding && setClubdeskOpen(!clubdeskOpen)}
          className="flex min-h-11 w-full items-center justify-between gap-2 px-4 py-3 text-left text-sm font-semibold text-foreground"
        >
          <span>{t('personalDataClubdesk')}</span>
          {!onboarding && (
            <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground/80 transition-transform ${clubdeskOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
          )}
        </button>
        {(clubdeskOpen || onboarding) && (
          <div className="space-y-4 border-t border-border px-4 py-4">
            {/* Anrede + Geschlecht */}
            <div className="grid grid-cols-2 gap-4">
              <FormField label={`${t('anrede')} ${t('optionalSuffix')}`}>
                <Select value={anrede} onValueChange={setAnrede}>
                  <SelectTrigger>
                    <SelectValue placeholder="—" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="mr">{t('mr')}</SelectItem>
                    <SelectItem value="ms">{t('mrs')}</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label={`${t('sex')} ${t('optionalSuffix')}`}>
                <Select value={sex} onValueChange={setSex}>
                  <SelectTrigger>
                    <SelectValue placeholder="—" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="m">{t('male')}</SelectItem>
                    <SelectItem value="f">{t('female')}</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
            </div>

            {/* Adresse */}
            <FormInput
              label={`${t('adresse')}${onboarding ? ' *' : ''}`}
              value={adresse}
              onChange={(e) => setAdresse(e.target.value)}
              autoComplete="address-line1"
              required
            />

            {/* PLZ + Ort */}
            <div className="grid grid-cols-[120px_1fr] gap-4">
              <FormInput
                label={`${t('plz')}${onboarding ? ' *' : ''}`}
                value={plz}
                onChange={(e) => setPlz(e.target.value)}
                autoComplete="postal-code"
                inputMode="numeric"
                maxLength={4}
                required
              />
              <FormInput
                label={`${t('ort')}${onboarding ? ' *' : ''}`}
                value={ort}
                onChange={(e) => setOrt(e.target.value)}
                autoComplete="address-level2"
                required
              />
            </div>

            {/* Nationalität — multi-select; the first pick is the primary one
                and is what ClubDesk (single-valued) receives. */}
            <CountryMultiSelect
              label={`${t('nationality')}${onboarding ? ' *' : ''}`}
              selected={nationalityCodes}
              onChange={setNationalityCodes}
              helperText={t('nationalityHint')}
            />

            {/* Herkunftsverband */}
            <FormField label={`${t('federationOfOrigin')} ${t('optionalSuffix')}`} helperText={t('federationOfOriginHint')}>
              <SearchableSelect
                options={fedOptions}
                value={federationOfOrigin}
                onChange={setFederationOfOrigin}
                searchPlaceholder={tc('searchCountry')}
              />
            </FormField>

            {/* Trainerausbildung (migration 274; BB rungs added by 281) — lives
                in this block because it is pushed to ClubDesk's "Trainer Lizenz"
                column (migration 275), like everything else here. Toggle chips
                rather than a dropdown: the set is small and multi-select, so
                every option fits on screen and the current answer reads without
                opening anything. Narrowed to the member's sport by
                trainerLicenceOptions. Optional, so it does not affect the
                onboarding gate. */}
            <FormField label={`${t('trainerLicences')} ${t('optionalSuffix')}`} helperText={t('trainerLicencesHint')}>
              <div className="flex flex-wrap gap-2">
                {trainerLicenceOptions.map((code) => {
                  const active = trainerLicences.includes(code)
                  return (
                    <button
                      key={code}
                      type="button"
                      role="checkbox"
                      aria-checked={active}
                      onClick={() => {
                        setTrainerLicences((prev) =>
                          prev.includes(code)
                            ? prev.filter((c) => c !== code)
                            : parseTrainerLicences([...prev, code].join(',')),
                        )
                      }}
                      className={`flex h-11 items-center gap-2 rounded-lg border px-3 text-sm transition-colors sm:h-9 ${
                        active
                          ? 'border-primary bg-primary/10 font-medium text-foreground'
                          : 'border-input bg-card text-foreground/85 hover:bg-accent'
                      }`}
                    >
                      <span className={`flex size-4 shrink-0 items-center justify-center rounded-[4px] border ${active ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-background dark:bg-input/30'}`}>
                        {active && <CheckIcon className="size-3.5" />}
                      </span>
                      {t(TRAINER_LICENCE_I18N_KEYS[code])}
                    </button>
                  )
                })}
              </div>
            </FormField>

            {/* Kantonsschule — asked at signup, but only ever stored on the
                application until migration 315 put it on the member. Most of the
                club is blank because nobody was ever asked, so this is the one
                place they can answer for themselves.

                ⚠ NOT a ClubDesk field, unlike its neighbours in this block: it
                is saved with the ordinary profile write and is deliberately
                absent from the /clubdesk-update diff. */}
            <FormField label={`${t('kantonsschule')} ${t('optionalSuffix')}`} helperText={t('kantonsschuleHint')}>
              <SearchableSelect
                options={kantonsschuleOptions}
                value={kantonsschule}
                onChange={setKantonsschule}
                searchPlaceholder={t('kantonsschuleSearch')}
              />
            </FormField>

            {/* AHV Nummer */}
            <FormInput
              label={`${t('ahvNummer')} ${t('optionalSuffix')}`}
              value={ahvNummer}
              onChange={(e) => { setAhvNummer(e.target.value); setFieldErr((p) => ({ ...p, ahv: '' })) }}
              aria-invalid={fieldErr.ahv ? true : undefined}
              onBlur={() => setFieldErr((p) => ({ ...p, ahv: normalizeAhv(ahvNummer).ok ? '' : t('invalidAhvFormat') }))}
              error={fieldErr.ahv}
              placeholder="756.XXXX.XXXX.XX"
            />

            {/* IBAN — member's own bank account for reimbursements. Also
                editable on the Finance payout card; kept here too on request. */}
            <FormInput
              label={`${t('iban')} ${t('optionalSuffix')}`}
              value={iban}
              onChange={(e) => { setIban(e.target.value); setFieldErr((p) => ({ ...p, iban: '' })) }}
              aria-invalid={fieldErr.iban ? true : undefined}
              onBlur={() => setFieldErr((p) => ({ ...p, iban: !iban.trim() || isValidIban(iban) ? '' : t('invalidIban') }))}
              error={fieldErr.iban}
              placeholder="CH00 0000 0000 0000 0000 0"
              helperText={t('ibanHint')}
            />

            {/* Read-only admin fields — noise for a first-run user, so
                onboarding hides them */}
            {!onboarding && (
              <div className="mt-2 space-y-2 rounded-xl border border-hairline bg-surface-sunken p-3">
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  {t('managedByAdmin')}
                </p>
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <div>
                    <span className="text-xs text-muted-foreground">{t('beitragskategorie')}</span>
                    <p className="text-foreground/85">{user.fee_category ? feeCategoryLabel(user.fee_category) : '—'}</p>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground">{tc('team')}</span>
                    <p className="text-foreground/85">{allTeamNames.join(', ') || '—'}</p>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground">{t('status')}</span>
                    <p className="text-foreground/85">{user.kscw_membership_active ? t('active') : t('passive')}</p>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Privacy — hidden in onboarding */}
      {!onboarding && (
        <div className="rounded-xl border border-hairline bg-surface-sunken p-4">
          <p className="mb-3 text-sm font-medium text-foreground/85">
            {t('privacySection')}
          </p>
          <div className="space-y-3">
            <label className="flex items-center gap-3 cursor-pointer">
              <Switch checked={hidePhone} onCheckedChange={setHidePhone} />
              <div>
                <span className="text-sm text-foreground/85">{t('hidePhone')}</span>
                <p className="text-xs text-muted-foreground">{t('hidePhoneHint')}</p>
              </div>
            </label>
            <label className="flex items-center gap-3 cursor-pointer">
              <Switch checked={hideEmail} onCheckedChange={setHideEmail} />
              <div>
                <span className="text-sm text-foreground/85">{t('hideEmail')}</span>
                <p className="text-xs text-muted-foreground">{t('hideEmailHint')}</p>
              </div>
            </label>
            <FormField label={t('birthdateVisibility')}>
              <Select value={birthdateVisibility} onValueChange={(v) => setBirthdateVisibility(v as 'full' | 'year_only' | 'hidden')}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="full">{t('birthdateVisibilityFull')}</SelectItem>
                  <SelectItem value="year_only">{t('birthdateVisibilityYearOnly')}</SelectItem>
                  <SelectItem value="hidden">{t('birthdateVisibilityHidden')}</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
            <label className="flex items-center gap-3 cursor-pointer">
              <Switch checked={websiteNamePrivate} onCheckedChange={setWebsiteNamePrivate} />
              <div>
                <span className="text-sm text-foreground/85">{t('websiteNameOnly')}</span>
                <p className="text-xs text-muted-foreground">{t('websiteNameOnlyHint')}</p>
              </div>
            </label>
          </div>
        </div>
      )}

      {/* Change password — hidden in onboarding.
          Prefer the in-app change (it verifies the current password, so it can re-wrap the
          member's encryption key and their identity document survives). The email reset
          link is the fallback for someone who has actually forgotten it — and it DESTROYS
          the key, because nobody can re-wrap with a secret nobody has. */}
      {!onboarding && (
        <div className="space-y-2 rounded-xl border border-hairline bg-surface-sunken px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium text-foreground/85">
              {t('changePassword')}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setChangePwOpen(true)}
            >
              {t('changePassword')}
            </Button>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              {t('forgotPassword')}
            </span>
            {resetSent ? (
              <span className="text-xs text-green-600 dark:text-green-400">
                {t('resetLinkSent')}
              </span>
            ) : (
              <Button
                type="button"
                variant="link"
                size="sm"
                onClick={handlePasswordReset}
                disabled={resetLoading}
                className="shrink-0 px-0 text-muted-foreground underline underline-offset-2"
              >
                {resetLoading ? tc('saving') : t('sendResetLink')}
              </Button>
            )}
          </div>
        </div>
      )}
      {changePwOpen && <ChangePasswordModal onClose={() => setChangePwOpen(false)} />}

      {/* Read-only fields — hidden in onboarding */}
      {!onboarding && user.license_nr && (
        <div className="rounded-xl border border-dashed border-input bg-surface-sunken p-3">
          <p className="mb-2 text-xs font-medium text-muted-foreground">
            {t('managedByCoach')}
          </p>
          <div className="text-sm text-muted-foreground">
            <span>{t('licenseNr')}: {user.license_nr}</span>
          </div>
        </div>
      )}

      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">{error}</p>
      )}

      {beforeActions && <div className="pt-2">{beforeActions}</div>}

      <div className="flex justify-end gap-3 pt-2">
        {/* No onCancel = hard gate (Layout's forced onboarding): saving is the
            only way out, so no skip/cancel button is offered. */}
        {onCancel && (onboarding ? (
          <Button
            type="button"
            variant="ghost"
            onClick={onCancel}
          >
            {t('skipForNow')}
          </Button>
        ) : (
          <Button
            type="button"
            variant="ghost"
            onClick={onCancel}
          >
            {tc('cancel')}
          </Button>
        ))}
        <Button
          type="submit"
          loading={loading}
        >
          {loading ? tc('saving') : onboarding ? t('completeProfile') : verify ? t('verifyConfirm') : tc('save')}
        </Button>
      </div>
    </form>
  )
}
