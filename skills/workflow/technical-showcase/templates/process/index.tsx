import { renderPage } from "../../components/showcase/shell"
import { AssetGallery, ProcessTimeline } from "../../components/showcase/content"
import { demo, scene, views } from "../demo"

renderPage({
  title:"Scene Assembly",
  sections:t=>{
    const steps=[t("Footprints","轮廓"),t("Volumes","体块"),t("Materials","材质")]
    return [{
      id:"result",label:t("Result","成果"),
      heading:t("From footprints to a 3D layout","从轮廓到三维布局"),
      body:<><img className="feature" src={scene(2)} alt={steps[2]}/><p>{demo(t)}</p></>
    },{
      id:"steps",label:t("Stages","步骤"),
      heading:t("How the layout takes shape","场景构建步骤"),
      body:<ProcessTimeline label={t("Stages","步骤")} steps={steps.map((name,i)=>({
        id:String(i),name,body:<img className="feature" src={scene(i)} alt={name}/>
      }))}/>
    },{
      id:"gallery",label:t("Gallery","图集"),
      heading:t("Views of the site","场地视角"),
      body:<AssetGallery visible={2} more={t("More views","更多视角")} less={t("Show fewer","收起")}
        items={views(t).map((name,i)=>({id:String(i),name,body:<img alt={name} src={scene(2,i)}/>}))}/>
    }]
  }
})
