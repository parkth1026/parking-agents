import { renderPage } from "../../components/showcase/shell"
import { MetricSummary } from "../../components/showcase/content"
import { demo, scene } from "../demo"

renderPage({
  title:"Scene Categories",
  sections:t=>[{
    id:"overview",label:t("Overview","概览"),
    heading:t("Group objects by material","按材质将对象分组"),
    body:<><img className="feature" src={scene(2)} alt={t("Three colour groups","三种颜色分组")}/><p>{demo(t)}</p></>
  },{
    id:"scope",label:t("Scope","范围"),
    heading:t("What the example includes","示例内容"),
    body:<MetricSummary metrics={[
      {label:t("Objects","对象"),value:"12",context:t("Four per row","每行四个")},
      {label:t("Categories","类别"),value:"3",context:t("One colour per category","每类一种颜色")},
      {label:t("Objects per category","每类对象数"),value:"4",context:demo(t)}
    ]}/>
  }]
})
