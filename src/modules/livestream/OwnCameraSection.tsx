import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ChevronDown, Copy, Eye, EyeOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import IconButton from '../../components/IconButton'
import { cn } from '@/lib/utils'
import { fetchRtmp, type RtmpInfo } from './livestreamApi'

/**
 * "Use your own camera": the RTMP server + stream key the Stream Pi sends on, for a phone
 * app or OBS. Collapsed by default; the key is fetched only when opened (every fetch is
 * audited server-side), held in state only while open, and masked until "Show".
 */
export default function OwnCameraSection({ errorText }: { errorText: (err: unknown) => string }) {
  const { t } = useTranslation('livestream')
  const [open, setOpen] = useState(false)
  const [info, setInfo] = useState<RtmpInfo | null>(null)
  const [loading, setLoading] = useState(false)
  const [showKey, setShowKey] = useState(false)

  async function toggle() {
    if (open) {
      setOpen(false); setInfo(null); setShowKey(false)
      return
    }
    setOpen(true)
    setLoading(true)
    try {
      setInfo(await fetchRtmp())
    } catch (err) {
      toast.error(errorText(err))
      setOpen(false)
    } finally {
      setLoading(false)
    }
  }

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(t('copied'))
    } catch {
      toast.error(t('error_generic'))
    }
  }

  return (
    <section className="rounded-2xl border border-hairline bg-card shadow-card">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="flex w-full min-h-11 items-center justify-between gap-3 rounded-2xl px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-5"
      >
        <span className="text-sm font-semibold text-foreground">{t('ownCamera')}</span>
        <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div className="space-y-3 px-4 pb-4 sm:px-5 sm:pb-5">
          <p className="text-xs text-muted-foreground">{t('ownCameraHelp')}</p>
          {loading && <p className="text-sm text-muted-foreground">{t('loading')}</p>}
          {info && (
            <>
              {info.piState && info.piState !== 'stopped' && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300">
                  {t('ownCameraPiBusy')}
                </p>
              )}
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
              <Button variant="outline" className="w-full" onClick={toggle}>{t('hideSection')}</Button>
            </>
          )}
        </div>
      )}
    </section>
  )
}
