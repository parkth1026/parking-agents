import { useId, useRef, useState, type ReactNode } from "react"
import { AspectRatio } from "../ui/aspect-ratio"
import { Button } from "../ui/button"
import { Slider } from "../ui/slider"
import type { Translate } from "./shell"

export type Route = { name: string; icon?: string; detail?: ReactNode }
type Pair<T> = [T, T]
export type View = { id: string; label: string; images: Pair<string>; thumb?: string }

export function TechnologyHeader({ name, icon, detail }: Route) {
  return <div className="route"><strong>{icon && <img alt="" src={icon}/>}{name}</strong>{detail && <span>{detail}</span>}</div>
}

export function VideoComparison({ routes, src, poster, chapters, label, captions }: {
  routes: Pair<Route>; src: string; poster?: string; label: string
  chapters: { time: number; name: string }[]
  captions?: { src: string; lang: string }
}) {
  const video = useRef<HTMLVideoElement>(null)
  const [time, setTime] = useState(0)
  return <>
    <div className="pair">{routes.map(r => <TechnologyHeader key={r.name} {...r}/>)}</div>
    <video ref={video} src={src} poster={poster} aria-label={label} controls playsInline muted
      onTimeUpdate={e => setTime(e.currentTarget.currentTime)}>
      {captions && <track kind="captions" src={captions.src} srcLang={captions.lang} default/>}
    </video>
    <div className="flex flex-wrap gap-2 mt-3">{chapters.map((c,i) =>
      <Button key={c.time} variant="secondary" aria-current={time >= c.time && time < (chapters[i+1]?.time ?? Infinity)}
        onClick={() => { if(video.current) video.current.currentTime = c.time }}>{c.name}</Button>)}</div>
  </>
}

export function Choices({ label, items, value, select }: {
  label: string; items: {id:string; label:string; thumb?:string}[]
  value: string; select: (value:string) => void
}) {
  const group = useId()
  return <div className="choices" role="radiogroup" aria-label={label}>{items.map(item =>
    <label key={item.id}><input type="radio" className="sr-only" name={group} value={item.id}
      onChange={() => select(item.id)} checked={value===item.id}/>
      {item.thumb && <img alt="" src={item.thumb}/>}{item.label}</label>)}</div>
}

export function ViewpointSelector({ views, value, select, label }: {
  views: View[]; value: string; select: (id:string) => void; label:string
}) {
  return <Choices label={label} value={value} select={select}
    items={views.map(v => ({...v, thumb:v.thumb ?? v.images[0]}))}/>
}

export function LinkedZoom({ zoom, change, label }: { zoom:number; change:(z:number)=>void; label:string }) {
  return <Choices label={label} value={String(zoom)} select={s => change(Number(s))}
    items={[1,2,3].map(z => ({id:String(z),label:z+"×"}))}/>
}

export function ImageComparison({ routes, view, t }: { routes:Pair<Route>; view:View; t:Translate }) {
  const [zoom,setZoom] = useState(1)
  const [pos,setPos] = useState([50,50])
  const [wipe,setWipe] = useState<number | null>(null)
  const pan = (x:number,y:number) => setPos([x,y].map(n => Math.max(0,Math.min(100,n))))
  const image = (i:number) => <img draggable={false} alt={routes[i].name+" · "+view.label}
    src={view.images[i]} style={{transform:"scale("+zoom+")",transformOrigin:pos.join("% ")+"%"}}/>
  const drag=useRef<number[] | null>(null)
  const frame = (i:number, overlay=false) => <div className="frame"
    style={zoom>1 ? {cursor:"grab",touchAction:"none"} : undefined}
    onPointerDown={e=>{
      if(zoom===1) return
      e.currentTarget.setPointerCapture(e.pointerId)
      drag.current=[e.clientX,e.clientY,...pos]
    }}
    onLostPointerCapture={()=>drag.current=null}
    onPointerMove={e=>{
      if(!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
      const [x,y,left,top]=drag.current
      const box=e.currentTarget.getBoundingClientRect()
      pan(left+(x-e.clientX)*100/box.width/(zoom-1),top+(y-e.clientY)*100/box.height/(zoom-1))
    }}><AspectRatio ratio={16/9}>
    {image(i)}
    {overlay && <div className="absolute inset-0" style={{clipPath:"inset(0 "+(100-wipe!)+"% 0 0)"}}>{image(0)}</div>}
    {overlay && <div className="absolute inset-y-0 border-l-2 border-white" style={{left:wipe+"%"}}/>}
  </AspectRatio></div>
  const ratio=t("Split position","分隔线位置")
  const reset=t("Reset","重置")
  return <div className="comparison">
    {wipe===null ? <div className="pair split">{routes.map((r,i)=>
      <div key={r.name}><TechnologyHeader {...r}/>{frame(i)}</div>)}</div> :
      <><div className="pair">{routes.map(r=><TechnologyHeader key={r.name} {...r}/>)}</div>
        {frame(1,true)}
        <Slider thumbLabel={ratio} className="min-h-11" value={[wipe]} onValueChange={v=>setWipe(v[0])}/></>}
    <div className="tools">
      <LinkedZoom label={t("Linked zoom","同步缩放")} zoom={zoom} change={setZoom}/>
      <Button variant="outline" onClick={()=>setWipe(wipe===null?50:null)}>
        {wipe===null?t("Wipe","滑动对比"):t("Side by side","并排")}</Button>
      {zoom>1 && <div role="group" aria-label={t("Pan","平移")}>
        {["←","↑","↓","→"].map((arrow,i)=><Button key={arrow} variant="ghost"
          onClick={()=>pan(pos[0]+[-20,0,0,20][i],pos[1]+[0,-20,20,0][i])}>{arrow}</Button>)}</div>}
      <Button variant="ghost" onClick={()=>{setZoom(1);pan(50,50);if(wipe!==null)setWipe(50)}}>{reset}</Button>
    </div>
  </div>
}
