import { useState } from 'react'
import { BookOpen, ChevronRight, GraduationCap, ArrowRight, Search, ArrowLeft, RefreshCw } from 'lucide-react'
import { Modal } from './Modal'
import { t } from './i18n'
import { TERMS_ZH, type TermKey } from './terms-zh'
import { GUIDE_ZH } from './guide-zh'
export function Glossary({ initial, close }: { initial?: TermKey; close: () => void }) {
  const [key, select] = useState<TermKey | undefined>(initial)
  const [query, search] = useState('')
  const rows = (Object.keys(TERMS_ZH) as TermKey[]).filter(
    (k) =>
      TERMS_ZH[k].join(' ').toLowerCase().includes(query.trim().toLowerCase()) ||
      k.toLowerCase().includes(query.toLowerCase()),
  )
  return (
    <Modal title={t('guide.word')} onClose={close}>
      <div className="dialog-body definitions">
        {key ? (
          <>
            <h2>{t('terms.' + key + '.0')}</h2>
            <p>{t('terms.' + key + '.1')}</p>
            <h3>{t('guide.example')}</h3>
            <p>{t('terms.' + key + '.2')}</p>
            <h3>{t('guide.trap')}</h3>
            <p>{t('terms.' + key + '.3')}</p>
            <button
              className="link"
              onClick={() => {
                search('')
                select(undefined)
              }}
            >
              <ArrowLeft size={15} />
              {t('guide.allWords')}
            </button>
          </>
        ) : (
          <>
            <label className="search">
              <Search size={16} />
              <input
                type="search"
                value={query}
                onChange={(e) => search(e.target.value)}
                placeholder={t('guide.searchWord')}
                aria-label={t('guide.searchWord')}
              />
            </label>
            <div className="term-index">
              {rows.map((k) => (
                <button key={k} onClick={() => select(k)}>
                  {t('terms.' + k + '.0')}
                  <ChevronRight size={14} />
                </button>
              ))}
            </div>
            {!rows.length && <p>{t('guide.none')}</p>}
          </>
        )}
      </div>
    </Modal>
  )
}
export function Term({ name }: { name: TermKey }) {
  const [open, show] = useState(false)
  return (
    <>
      <button type="button" className="term" onClick={() => show(true)}>
        {t('terms.' + name + '.0')}
      </button>
      {open && <Glossary initial={name} close={() => show(false)} />}
    </>
  )
}
function LessonArt() {
  return (
    <svg viewBox="0 0 196 162" className="lesson-art" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="cover" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#f9fdff" />
          <stop offset="1" stopColor="#a7caff" />
        </linearGradient>
        <linearGradient id="spine">
          <stop stopColor="#a6bdff" />
          <stop offset=".55" stopColor="white" />
          <stop offset="1" stopColor="#b8dcff" />
        </linearGradient>
        <linearGradient id="edge" x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="#94e7ff" />
          <stop offset="1" stopColor="#4095fa" />
        </linearGradient>
      </defs>
      <ellipse
        cx="110"
        cy="99"
        rx="81"
        ry="40"
        stroke="white"
        opacity=".25"
        transform="rotate(-24 110 99)"
        strokeDasharray="4 4"
      />
      <path
        d="M39 104L120 70L172 96Q179 100 170 106L95 145Q90 147 84 143L40 117Q33 114 39 104"
        fill="#2149c9"
        opacity=".42"
      />
      <path d="M34 92L112 53L170 83V98L88 140 35 110Z" fill="#76abff" />
      <path d="M34 92L88 122V140L35 110Z" fill="#97baff" />
      <path d="M171 84L89 124V136L171 96Z" fill="url(#spine)" />
      <path d="M34 92L118 52L173 83L88 125Z" fill="#86aaff" stroke="#c7dfff" strokeWidth="1.5" />
      <path d="M39 74L113 46L164 71V83L88 121L39 93Z" fill="#d6edff" />
      <path d="M88 110L165 70V82L88 121Z" fill="url(#edge)" />
      <path d="M39 74L117 39L166 70L89 109Z" fill="url(#cover)" stroke="white" strokeWidth="2" />
      <path d="M43 80L89 107L89 119L43 93Z" fill="#a8bcff" />
      <path d="M70 98L80 103V123L75 116L70 118Z" fill="#ffd682" />
      <g transform="translate(2 -2)">
        {[25, 45, 33, 58].map((h, i) => {
          const x = 59 + i * 23,
            y = 78 - i * 1.8
          return (
            <g key={i}>
              <path
                d={'M' + (x + 6) + ' ' + (y + 6) + 'V' + (y - h - 9)}
                stroke={i === 2 ? '#eff2ff' : '#6edaff'}
                strokeWidth="2.5"
              />
              <path
                d={'M' + x + ' ' + (y - h) + 'l6 -3 6 3v' + h + 'l-6 3 -6 -3Z'}
                fill={i === 2 ? '#b8c8ff' : '#44c4fb'}
              />
              <path
                d={'M' + x + ' ' + (y - h) + 'l6 3v' + h + 'l-6 -3Z'}
                fill={i === 2 ? '#818ffc' : '#4a87ff'}
              />
              <path d={'M' + x + ' ' + (y - h) + 'l6 -3 6 3 -6 3Z'} fill="white" />
            </g>
          )
        })}
      </g>
      <path
        d="M18 46Q26 46 27 35Q28 46 37 46Q28 47 27 57Q26 47 18 46M151 32Q158 32 159 22Q160 32 168 32Q160 33 159 42Q158 33 151 32"
        fill="#fff"
      />
      <circle cx="176" cy="112" r="3" fill="#71dcff" />
      <circle cx="41" cy="121" r="3" fill="#b6d6ff" />
    </svg>
  )
}
export function Lesson() {
  const [quiz, select] = useState(0),
    [answer, choose] = useState<number | null>(null),
    [open, show] = useState(false)
  const key = 'guide.questions.' + quiz + '.'
  const correct = quiz % 2
  const title = t(key + 'q')
  const change = () => {
    choose(null)
    select((quiz + 1) % GUIDE_ZH.questions.length)
  }
  return (
    <section className="lesson">
      <LessonArt />
      <div>
        <h3>
          <GraduationCap size={19} />
          {t('guide.class')}
        </h3>
        <h2>{title}</h2>
        <button onClick={() => show(true)}>
          {t('guide.quiz')}
          <ArrowRight size={15} />
        </button>
      </div>
      {open && (
        <Modal title={t('guide.class')} onClose={() => show(false)}>
          <div className="dialog-body quiz-body">
            <h2>{title}</h2>
            {['a', 'b'].map((k, i) => (
              <button key={k} aria-pressed={answer === i} onClick={() => choose(i)}>
                {t(key + k)}
              </button>
            ))}
            {answer !== null && (
              <div role="status">
                <h3>
                  <BookOpen size={16} />
                  {t(answer === correct ? 'guide.right' : 'guide.wrong')}
                </h3>
                <p>{t(key + 'why')}</p>
              </div>
            )}
            <button className="link" onClick={change}>
              <RefreshCw size={15} />
              {t('guide.moreClass')}
            </button>
          </div>
        </Modal>
      )}
    </section>
  )
}
