import { useEffect, useRef, useState, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import logo from "../../assets/51world.svg?inline"
import "./theme.css"

export type Translate = (en: string, cn: string) => string
type Section = { id: string; label: string; heading: string; body: ReactNode }
type Page = { title: string; sections: (t: Translate) => Section[] }
const codes = ["en", "zh-CN"]
const labels = ["English", "简体中文"]

export function LanguageSwitcher({ lang, select }: {
  lang: number; select: (value: number) => void
}) {
  return <div className="lang" role="group" aria-label={["Language","语言"][lang]}>
    {labels.map((text, i) =>
      <button key={text} lang={codes[i]} data-lang={codes[i]} aria-pressed={lang === i}
        onClick={() => select(i)}>{text}</button>)}
  </div>
}

export function ShowcaseHeader({ title, sections, children }: {
  title: string; sections: Section[]; children: ReactNode
}) {
  const header = useRef<HTMLElement>(null)
  useEffect(() => {
    const observer = new ResizeObserver(() =>
      document.documentElement.style.setProperty("--header-height", header.current!.getBoundingClientRect().height + "px"))
    observer.observe(header.current!)
    return () => observer.disconnect()
  }, [])
  return <header ref={header} className="bar showcase"><div className="wrap">
    <a className="brand" href="#top"><img src={logo} alt="51WORLD"/><i/><strong>{title}</strong></a>
    <nav>{sections.map(s => <a key={s.id} href={"#" + s.id}>{s.label}</a>)}</nav>
    {children}
  </div></header>
}

function PageView({ title, sections }: Page) {
  const [lang, setLang] = useState(0)
  const t: Translate = (...text) => text[lang]
  const content = sections(t)
  useEffect(() => {
    document.documentElement.lang = codes[lang]
    document.title = title + " · " + content[0].heading
  }, [lang, title, content[0].heading])
  return <>
    <ShowcaseHeader title={title} sections={content}>
      <LanguageSwitcher lang={lang} select={setLang}/>
    </ShowcaseHeader>
    <main>{content.map(({id,label,heading,body}, i) => {
      const Heading = i ? "h2" : "h1"
      return <section key={id} id={id}><div className="wrap">
        <div className="kicker">{String(i+1).padStart(2,"0")}　/　{label}</div>
        <Heading>{heading}</Heading>{body}
      </div></section>
    })}</main>
  </>
}

export function renderPage(page: Page) {
  createRoot(document.getElementById("root")!).render(<PageView {...page}/>)
}
