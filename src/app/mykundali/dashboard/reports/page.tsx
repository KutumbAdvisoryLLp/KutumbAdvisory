'use client'

import { useEffect, useState, useMemo, useRef } from 'react'
import { motion } from 'framer-motion'
import { Download, Printer, Check, TrendingUp, PhoneCall } from 'lucide-react'
import Button from '@/components/Button'
import { createClient } from '@/lib/supabase/client'
import { useMykundaliAuth } from '@/components/mykundali/AuthContext'
import { getScoreColor, getScoreStatus } from '@/types'
import type { ActionItem, GrahaId, FamilyProfile, Member, InvestmentEntry, InsuranceEntry } from '@/types'

interface ReportData {
  overallScore: number
  overallStatus: string
  completedAt: string
  grahaScores: Partial<Record<GrahaId, number>>
  recommendations: string[]
  advisorNotes: string
  actionPlan: ActionItem[]
}

export default function ReportsPage() {
  const supabase = useMemo(() => createClient(), [])
  const { userId, user } = useMykundaliAuth()
  const [downloading, setDownloading] = useState(false)
  const [printing, setPrinting] = useState(false)
  const [actionError, setActionError] = useState('')
  const [email, setEmail] = useState<string | null>(null)
  const emailInputRef = useRef<HTMLInputElement>(null)
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [sendError, setSendError] = useState('')
  const [report, setReport] = useState<ReportData | null>(null)
  const [profile, setProfile] = useState<FamilyProfile | null>(null)
  const [grahaAnswers, setGrahaAnswers] = useState<Record<string, Record<string, string>> | undefined>(undefined)

  useEffect(() => {
    if (!userId) return
    ;(async () => {
      const [resultRes, profileRes, answersRes] = await Promise.all([
        supabase.from('assessment_results').select('*').eq('customer_id', userId).maybeSingle(),
        supabase.from('family_profiles').select('*').eq('customer_id', userId).maybeSingle(),
        supabase.from('assessment_answers').select('graha_id, question_id, value').eq('customer_id', userId),
      ])

      if (answersRes.data) {
        const map: Record<string, Record<string, string>> = {}
        for (const row of answersRes.data) {
          if (!map[row.graha_id]) map[row.graha_id] = {}
          map[row.graha_id][row.question_id] = row.value as unknown as string
        }
        setGrahaAnswers(map)
      }

      if (resultRes.data) {
        const data = resultRes.data
        const rawDate = data.updated_at
        const parsedDate = rawDate ? new Date(rawDate) : new Date()
        const validDate = isNaN(parsedDate.getTime()) ? new Date() : parsedDate
        const formattedDate = validDate.toLocaleDateString('en-IN', {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        })

        setReport({
          overallScore: data.overall_score,
          overallStatus: data.overall_status,
          completedAt: formattedDate,
          grahaScores: (data.graha_scores as unknown as Partial<Record<GrahaId, number>>) ?? {},
          recommendations: data.recommendations ?? [],
          advisorNotes: data.advisor_notes ?? '',
          actionPlan: (data.action_plan as unknown as ActionItem[]) ?? [],
        })
      }

      if (profileRes.data) {
        const d = profileRes.data
        const pm = d.primary_member as (FamilyProfile['primaryMember'] & {
          goalTimeHorizons?: Record<string, string>
          familyName?: string
          timeHorizon?: string
          netWorthWorksheet?: FamilyProfile['netWorthWorksheet']
        }) | null
        setProfile({
          primaryMember: {
            name: pm?.name ?? '',
            age: pm?.age ?? 35,
            relation: pm?.relation ?? 'self',
            occupation: pm?.occupation ?? '',
            income: pm?.income ?? 0,
          },
          spouse: (d.spouse as unknown as Member) ?? undefined,
          children: (d.children as unknown as Member[]) ?? [],
          monthlyExpenses: d.monthly_expenses ?? 0,
          totalAssets: d.total_assets ?? 0,
          totalLiabilities: d.total_liabilities ?? 0,
          riskProfile: d.risk_profile ?? 'moderate',
          goals: d.goals ?? [],
          goalTimeHorizons: pm?.goalTimeHorizons ?? {},
          existingInvestments: (d.existing_investments as unknown as InvestmentEntry[]) ?? [],
          existingInsurance: (d.existing_insurance as unknown as InsuranceEntry[]) ?? [],
          familyName: pm?.familyName ?? '',
          timeHorizon: pm?.timeHorizon ?? '',
          netWorthWorksheet: pm?.netWorthWorksheet ?? {
            assets: { bankFD: 0, mutualFunds: 0, shares: 0, property: 0, gold: 0, epfPpfNps: 0, insuranceValue: 0 },
            liabilities: { homeLoan: 0, personalLoan: 0, vehicleLoan: 0, creditCard: 0, otherLoans: 0 }
          },
        })
      }
    })()
  }, [userId, supabase])

  const handleDownload = async () => {
    if (!report) return
    setDownloading(true)
    setActionError('')
    try {
      const { downloadFullReportPdf } = await import('@/lib/kundali/pdf-generator')
      await downloadFullReportPdf({
        user,
        profile,
        report,
        grahaAnswers,
      })
    } catch (err) {
      console.error('Failed to generate PDF report:', err)
      setActionError('Could not prepare the report PDF. Please try again.')
    } finally {
      setDownloading(false)
    }
  }

  const handlePrint = async () => {
    if (!report) return
    const printWindow = window.open('', '_blank')
    if (!printWindow) {
      setActionError('Allow pop-ups to open the report for printing.')
      return
    }

    setPrinting(true)
    setActionError('')
    try {
      const { printFullReportPdf } = await import('@/lib/kundali/pdf-generator')
      await printFullReportPdf({
        user,
        profile,
        report,
        grahaAnswers,
      }, printWindow)
    } catch (err) {
      console.error('Failed to print full report:', err)
      setActionError('Could not prepare the report for printing. Please try again.')
    } finally {
      setPrinting(false)
    }
  }

  const handleSendEmail = async () => {
    if (!report || sending) return
    setSendError('')
    setSent(false)

    if (!emailInputRef.current?.checkValidity()) {
      setSendError('Enter a valid email address.')
      return
    }

    setSending(true)
    try {
      const { generateFullReportPdf } = await import('@/lib/kundali/pdf-generator')
      const pdf = await generateFullReportPdf({ user, profile, report, grahaAnswers })
      const body = new FormData()
      body.append('email', (email ?? user?.email ?? '').trim())
      body.append('report', pdf, 'Kutumb_Financial_Kundali_Report.pdf')

      const response = await fetch('/api/mykundali/reports/send', { method: 'POST', body })
      const result = await response.json()
      if (!response.ok) {
        setSendError(result.error ?? 'Could not send the report. Please try again.')
        return
      }

      setSent(true)
      setTimeout(() => setSent(false), 3000)
    } catch (err) {
      console.error('Failed to send report email:', err)
      setSendError('Could not send the report. Please try again.')
    } finally {
      setSending(false)
    }
  }

  return (
    <div>
      <div className="text-center max-w-2xl mx-auto">
        <h1 className="font-serif text-3xl text-navy">Reports &amp; Downloads</h1>
        <p className="text-slate mt-1">Download your Financial Kundali report.</p>
      </div>

      <div className="mt-8 max-w-2xl mx-auto">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="p-4 sm:p-8 bg-white rounded-3xl border border-slate-lighter/20 shadow-card"
        >
          {/* Preview */}
          <div className="mb-6 p-4 sm:p-8 bg-cream print:bg-white rounded-2xl border border-slate-lighter/20 print:border-navy/20">
            <div className="text-center pb-6 border-b border-slate-lighter/30 print:border-navy/20">
              <span className="text-4xl block mb-2">✦</span>
              <p className="font-serif text-2xl text-navy">Financial Kundali Report</p>
              <p className="text-sm text-slate mt-1">
                {profile?.primaryMember?.name || profile?.familyName || (user?.fullName && !user.fullName.includes('@') ? user.fullName : '') || user?.fullName || 'Your Report'}
                {report && ` · ${report.completedAt}`}
              </p>
              <p className="text-xs text-slate-light mt-1">Kutumb Advisory</p>
            </div>

            {!report ? (
              <p className="text-sm text-slate text-center py-10">Your report will appear here once your assessment is complete.</p>
            ) : (
              <>
                <div className="text-center py-8">
                  <p className="text-xs uppercase tracking-wide text-slate-light font-semibold">Overall Financial Kundali Score</p>
                  <p className="font-serif text-5xl text-navy mt-2">
                    {report.overallScore}<span className="text-2xl text-slate">/90</span>
                  </p>
                  <span
                    className="inline-block mt-3 px-4 py-1.5 rounded-full text-xs font-semibold border"
                    style={{ color: getScoreColor(getScoreStatus(report.overallScore, 90)), borderColor: 'currentColor' }}
                  >
                    {report.overallStatus}
                  </span>
                </div>
              </>
            )}
          </div>

          {/* Download & Print */}
          <div className="flex flex-col sm:flex-row gap-3 sm:gap-4 mb-6 print:hidden">
            <Button
              showArrow={false}
              onClick={handleDownload}
              loading={downloading}
              disabled={!report}
              size="lg"
              className="flex-1 flex flex-row items-center justify-center gap-2 whitespace-nowrap"
            >
              <Download size={16} strokeWidth={1.75} className="shrink-0" />
              <span>{downloading ? 'Preparing...' : 'Download PDF'}</span>
            </Button>
            <Button
              showArrow={false}
              variant="secondary"
              size="lg"
              onClick={handlePrint}
              loading={printing}
              disabled={!report}
              className="flex-1 flex flex-row items-center justify-center gap-2 whitespace-nowrap"
            >
              <Printer size={16} strokeWidth={1.75} className="shrink-0" />
              <span>{printing ? 'Preparing...' : 'Print'}</span>
            </Button>
          </div>
          {actionError && <p role="alert" className="mb-6 text-sm text-red-600">{actionError}</p>}

          {/* Email */}
          <div className="print:hidden">
            <label className="block text-sm font-medium text-charcoal mb-2">
              Send to Email
            </label>
            <div className="flex gap-3">
              <input
                ref={emailInputRef}
                id="report-email"
                type="email"
                value={email ?? user?.email ?? ''}
                required
                onChange={(e) => {
                  setEmail(e.target.value)
                  setSent(false)
                  setSendError('')
                }}
                className="flex-1 px-4 py-3 rounded-xl border-2 border-slate-lighter bg-white focus:border-gold focus:outline-none transition-colors"
              />
              <Button
                showArrow={false}
                onClick={handleSendEmail}
                loading={sending}
                disabled={!report || sent}
                className="gap-2 shrink-0"
              >
                {sent ? (
                  <>
                    <Check size={16} strokeWidth={2} /> Sent
                  </>
                ) : (
                  'Send'
                )}
              </Button>
            </div>
            {sendError && <p role="alert" className="mt-2 text-sm text-red-600">{sendError}</p>}
            {sent && <p role="status" className="mt-2 text-sm text-green-700">Report email sent successfully.</p>}
          </div>

          {/* Expert Advice & SIP Purchase Actions */}
          <div className="mt-8 pt-6 border-t border-slate-lighter/30 grid sm:grid-cols-2 gap-3 print:hidden">
            <div className="relative group">
              <a
                href="tel:+919831610210"
                className="w-full p-4 bg-navy text-white rounded-2xl flex items-center justify-center gap-3 font-medium hover:bg-navy/90 transition-all shadow-md"
              >
                <PhoneCall size={18} strokeWidth={2} />
                <span>Talk to Expert</span>
              </a>
              <div className="absolute left-1/2 -translate-x-1/2 bottom-full mb-2 hidden group-hover:flex flex-col items-center bg-navy text-white text-xs py-2 px-3.5 rounded-xl shadow-xl border border-gold/40 z-50 whitespace-nowrap pointer-events-none">
                <span className="font-semibold text-gold text-[10px] uppercase tracking-wider">Direct Helpline</span>
                <span className="font-mono text-xs text-white font-bold mt-0.5">+91 98316 10210</span>
              </div>
            </div>

            <a
              href="#"
              className="p-4 bg-gold text-white font-semibold rounded-2xl flex items-center justify-center gap-2 hover:bg-gold-dark transition-all shadow-md"
            >
              <TrendingUp size={18} strokeWidth={2} />
              <span>SIP Purchase</span>
            </a>
          </div>
        </motion.div>
      </div>
    </div>
  )
}
