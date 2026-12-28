import { useState } from "react"
import { renderPage, type Translate } from "../../components/showcase/shell"
import { ImageComparison, ViewpointSelector, type View } from "../../components/showcase/comparison"
import { CapabilityMatrix } from "../../components/showcase/content"
import { demo, scene, views } from "../demo"

function Explorer({ t }: { t:Translate }) {
  const [id,setId]=useState("0")
  const items:View[]=views(t).map((label,i)=>({id:String(i),label,images:[scene(1,i),scene(2,i)]}))
  return <>
    <ImageComparison t={t} view={items[Number(id)]} routes={[
      {name:t("Single material","单一材质"),detail:"A"},
      {name:t("By category","按类别"),detail:"B"}
    ]}/>
    <ViewpointSelector label={t("Viewpoint","视角")} views={items} value={id} select={setId}/>
    <p>{demo(t)}</p>
  </>
}

renderPage({
  title:"Material Comparison",
  sections:t=>[{
    id:"compare",label:t("Views","视角"),
    heading:t("One layout, two material settings","同一布局，两种材质设置"),
    body:<Explorer t={t}/>
  },{
    id:"settings",label:t("Settings","设置"),
    heading:t("What changes between views?","两个画面有哪些差异？"),
    body:<CapabilityMatrix caption={demo(t)} columns={[t("Setting","设置"),"A","B"]}
      rows={[[t("Objects","对象"),"12","12"],[t("Materials","材质"),"1","3"]]}/>
  }]
})
