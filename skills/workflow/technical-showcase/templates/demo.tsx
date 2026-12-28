import type { Translate } from "../components/showcase/shell"

export const demo = (t:Translate) => t("Illustration · sample data","示意图 · 示例数据")
export const views = (t:Translate) => [
  t("Overview","全景"), t("West yard","西区"), t("East yard","东区")
]

export function scene(stage:number, view=0) {
  const cells = Array.from({length:12},(_,i)=>{
    const x=(i%4)*84, y=Math.floor(i/4)*53
    const h=stage===0 ? 0 : 12+(i%3)*9
    const fill=stage===2 ? ["#70bcb1","#dba66a","#7898b3"][i%3] : "#e1e9ec"
    return `<g transform="translate(${x} ${y})">
      <path fill="#3c5566" d="M0 32h61l${-h} ${-h}h-61z"/>
      <path fill="#638091" d="M61 32V0l${-h} ${-h}v32z"/>
      <rect x="${-h}" y="${-h}" width="61" height="32" fill="${fill}" stroke="#355469"/>
      </g>`
  }).join("")
  const box=["0 0 640 360","64 40 384 216","200 104 384 216"][view]
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">
    <defs><pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse">
      <path d="M24 0H0V24" stroke="#ffffff" stroke-opacity=".25" fill="none"/></pattern></defs>
    <rect width="640" height="360" fill="#86afbf"/>
    <g transform="matrix(1 .4 -1 .4 240 88)">
      <rect x="-90" y="-100" width="530" height="360" fill="#cfdbda" stroke="#f6f9f9" stroke-width="8"/>
      <rect x="-90" y="-100" width="530" height="360" fill="url(#grid)"/>
      <path d="M-90 -34H440 M-90 212H440" stroke="#65818a" stroke-width="22"/>
      <path d="M-90 -34H440 M-90 212H440" stroke="white" stroke-dasharray="9 9"/>
      ${cells}
    </g></svg>`
  return "data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg)
}
