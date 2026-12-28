import { useState, type ReactNode } from "react"
import { ChevronDown } from "lucide-react"
import { motion, useReducedMotion } from "motion/react"
import { Card } from "../ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../ui/collapsible"
import { Button } from "../ui/button"

type Step = { id: string; name: string; body: ReactNode }

export function ProcessTimeline({ steps, label }: { steps: Step[]; label: string }) {
  const reduced = useReducedMotion()
  return <Tabs defaultValue={steps[0].id}>
    <TabsList aria-label={label} className="h-auto max-w-full flex-wrap group-data-[orientation=horizontal]/tabs:h-auto">
      {steps.map((s,i)=><TabsTrigger key={s.id} value={s.id}>{i+1}　{s.name}</TabsTrigger>)}
    </TabsList>
    {steps.map(s=><TabsContent key={s.id} value={s.id}>
      <motion.div initial={reduced ? false : {opacity:0.6}} animate={{opacity:1}} transition={{duration:0.18}}>
        {s.body}
      </motion.div>
    </TabsContent>)}
  </Tabs>
}

export function AssetGallery({ items, more, less, visible=3 }: {
  items:Step[]; more:string; less:string; visible?:number
}) {
  const [open,setOpen]=useState(false)
  const grid=(entries:Step[])=><div className="tiles">{entries.map(s=>
    <Card key={s.id}><h3>{s.name}</h3>{s.body}</Card>)}</div>
  return <Collapsible open={open} onOpenChange={setOpen}>
    {grid(items.slice(0,visible))}
    {items.length>visible && <>
      <CollapsibleTrigger asChild><Button variant="outline">{open?less:more}
        <ChevronDown aria-hidden className={open?"rotate-180":""}/></Button></CollapsibleTrigger>
      <CollapsibleContent>{grid(items.slice(visible))}</CollapsibleContent>
    </>}
  </Collapsible>
}

export function CapabilityMatrix({ columns, rows, caption }: {
  columns:[string,string,string]; rows:[string,string,string][]; caption:string
}) {
  return <table><caption className="sr-only">{caption}</caption>
    <thead><tr>{columns.map(c=><th key={c} scope="col">{c}</th>)}</tr></thead>
    <tbody>{rows.map(([name,a,b])=><tr key={name}><th scope="row">{name}</th><td>{a}</td><td>{b}</td></tr>)}</tbody>
  </table>
}

export function MetricSummary({ metrics }: {
  metrics:{ label:string; value:string; context:string }[]
}) {
  return <div className="tiles">{metrics.map(m=><Card key={m.label}>
    <h3>{m.label}</h3><strong className="text-3xl tabular-nums">{m.value}</strong><p>{m.context}</p>
  </Card>)}</div>
}
