import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Copy, Eye, EyeOff } from 'lucide-react'
import IconButton from '../../components/IconButton'
import { fetchRtmp, type RtmpInfo, type StreamState } from './livestreamApi'

/**
 * "Own camera" tab: the RTMP server + stream key the Stream Pi sends on, for a phone
 * app or OBS. The key is fetched once per visit of the tab (mount; every fetch is
 * audited server-side), held only in this component's state, and masked until "Show".
 * `piState` is the live state from the page's status read; the key response's own
 * state is the fallback.
 */
export default function OwnCameraPanel({ errorText, piState }: { errorText: (err: unknown) => string; piState: StreamState | null }) {
  const { t } = useTranslation('livestream')
  const [info, setInfo] = useState<RtmpInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showKey, setShowKey] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetchRtmp().then(
      (r) => { if (!cancelled) setInfo(r) },
      (err) => { if (!cancelled) setError(errorText(err)) },
    )
    return () => { cancelled = true }
    // Once per visit of the tab: a new errorText (language switch) must not re-read the key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const sending = (piState ?? info?.piState ?? 'stopped') !== 'stopped'

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(t('copied'))
    } catch {
      toast.error(t('error_generic'))
    }
  }

  return (
    <section className="space-y-3 rounded-2xl border border-hairline bg-card p-4 shadow-card sm:p-5">
      <h2 className="text-sm font-semibold text-foreground">{t('ownCamera')}</h2>
      <p className="text-xs text-muted-foreground">{t('ownCameraHelp')}</p>
      {sending && info && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300">
          {t('ownCameraPiBusy')}
        </p>
      )}
      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </p>
      )}
      {!info && !error && <p className="text-sm text-muted-foreground">{t('loading')}</p>}
      {info && (
        <>
          <div className="rounded-xl border border-hairline bg-surface-sunken p-3">
            <p className="text-xs font-medium text-muted-foreground">{t('rtmpServer')}</p>
            <div className="mt-1 flex items-center gap-2">
              <code className="min-w-0 flex-1 break-all text-sm text-foreground">{info.server ?? '–'}</code>
              {info.server && <IconButton label={t('copyServer')} onClick={() => copy(info.server!)}><Copy /></IconButton>}
            </div>
            {info.serverAlt && (
              <p className="mt-1 break-all text-xs text-muted-foreground">{t('rtmpServerAlt', { server: info.serverAlt })}</p>
            )}
          </div>
          <div className="rounded-xl border border-hairline bg-surface-sunken p-3">
            <p className="text-xs font-medium text-muted-foreground">{t('streamKey')}</p>
            <div className="mt-1 flex items-center gap-2">
              <code className="min-w-0 flex-1 break-all text-sm text-foreground">{showKey ? info.key : '•'.repeat(16)}</code>
              <IconButton label={showKey ? t('hideKey') : t('showKey')} onClick={() => setShowKey((v) => !v)}>
                {showKey ? <EyeOff /> : <Eye />}
              </IconButton>
              <IconButton label={t('copyKey')} onClick={() => copy(info.key)}><Copy /></IconButton>
            </div>
          </div>
        </>
      )}
    </section>
  )
}
