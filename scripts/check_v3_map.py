"""Run a browser against synthetic AMap and Loca SDKs. No network or real keys."""
import json

from playwright.sync_api import sync_playwright, expect

if __package__:
    from .check_online_ui import local_service, SDK
    from .check_live_map import check_workspace
else:
    from check_online_ui import local_service, SDK
    from check_live_map import check_workspace


ADAPTER = r"""
const s=window.audit={active:[],calls:[],errors:[],layers:[],destroyed:[],animated:false,places:[]}
function ensure(test,msg){if(!test){s.errors.push(msg);throw new Error(msg)}}
function pair(p){ensure(p instanceof Array&&p.length===2&&p.every(Number.isFinite),'coordinate outside the iframe realm')}
const ctx=HTMLCanvasElement.prototype.getContext
HTMLCanvasElement.prototype.getContext=function(k,...a){
  if(k==='webgl')return window.parent.flatOnly?null:{getExtension(){return null}}
  return ctx.call(this,k,...a)
}
const A=window.AMap
function layer(name){
 return class {
   constructor(opts={}){
     this.kind=name
     if(opts.center)pair(opts.center)
     if(opts.path){ensure(opts.path instanceof Array,'path');opts.path.forEach(pair)}
     if(opts.position&&name==='Marker')pair(opts.position)
     if(opts.zooms)ensure(opts.zooms instanceof Array,'zooms')
     this.options=opts
   }
 }
}
for(const k of ['Buildings','Polygon','Polyline','Circle','Scale','Marker']) A[k]=layer(k)
A.TileLayer={Satellite:layer('Satellite'),RoadNet:layer('RoadNet')}
A.Map=class extends A.Map{
 constructor(id,opts){
  super()
  if(window.parent.graphicsFail&&opts.viewMode==='3D'){
    s.graphicsFailed=true
    throw Error('WebGL renderer unavailable')
  }
  pair(opts.center)
  s.init=opts
  this.rotation=opts.rotation;this.pitch=opts.pitch
 }
 setZoomAndCenter(zoom,position){pair(position);s.zoom=zoom;s.position=position}
 setPitch(pitch){s.pitch=this.pitch=pitch}
 setRotation(r){s.rotation=this.rotation=r}
 getPitch(){return this.pitch}
 getRotation(){return this.rotation}
 addControl(item){s.scale=item.kind}
 add(item){
   s.calls.push(item.kind);s.active.push(item)
   if(item.options.content)document.body.appendChild(item.options.content)
 }
 remove(item){
   item.options.content?.remove()
   s.active=s.active.filter(x=>x!==item)
 }
 containerToLngLat(p){return {lng:120+(p.x-210)/35000,lat:30-(p.y-300)/35000}}
}
A.AutoComplete=class{
 search(text,cb){s.tips=text;cb('complete',{tips:[{name:'提示咖啡'}]})}
}
A.PlaceSearch=class{
 constructor(opts){s.opts=opts;this.page=opts.pageIndex;ensure(opts.citylimit===true,'city limit')}
 result(keyword,method,cb){
  s.places.push(method)
  if(keyword==='回退')return cb('error','TIMEOUT')
  if(keyword==='空结果')return cb('no_data',{})
  if(keyword==='限流')return cb('error','QPS_OVER_LIMIT')
  if(keyword==='数字配额')return cb('error',{infocode:'10003',info:'DAILY_LIMIT'})
  if(keyword==='数字授权')return cb('error',{infocode:10006,info:'DOMAIN_MISMATCH'})
  const poi={id:'SHOP'+this.page,name:keyword+' '+this.page+' 店',location:{lng:120.003,lat:30},cityname:'杭州市',
       navi:{entr_location:'120.003650,30.000100'},
       business:{brand:'示例',rating:'4.7',opentime_today:'00:00-24:00'}}
  const data={poiList:{count:11,pois:[poi,poi,{...poi,id:'outcity',name:'异地',cityname:'北京市'}]}}
  if(keyword==='延迟'){setTimeout(()=>cb('complete',data),650);return}
  cb('complete',data)
 }
 search(k,cb){this.result(k,'city',cb)}
 searchNearBy(k,c,r,cb){pair(c);s.radius=r;this.result(k,'nearby',cb)}
 searchInBounds(k,shape,cb){ensure(shape instanceof A.Polygon,'polygon');this.result(k,'shape',cb)}
}
window.___onAPILoaded()
"""

LOCA=r"""
const s=window.audit
class GeoJSONSource{
 constructor({data}){
  ensure(data.features instanceof Array,'features realm')
  this.features=data.features
  for(const {geometry:g} of data.features){
    if(g.type==='Point')pair(g.coordinates)
    else {ensure(g.type==='LineString','geometry');g.coordinates.forEach(pair)}
  }
 }
}
class Container{
 constructor(opts){s.container=!!opts.map;this.animate={start(){s.animated=true},pause(){s.animated=false}}}
 remove(l){s.layers=s.layers.filter(x=>x!==l)}
 destroy(){s.container=false}
}
window.Loca={Container,GeoJSONSource,AmbientLight:class {},DirectionalLight:class {}}
for(const name of ['ScatterLayer','HeatMapLayer','PulseLinkLayer','PulseLineLayer','PrismLayer']){
 window.Loca[name]=class {
  constructor(opts){this.name=name;s.layers.push(this);ensure(opts.zooms instanceof Array,'Loca ranges')}
  setSource(source){this.source=source}
  setStyle(opts){
    s.calls.push(name)
    const data=this.source.features
    ensure(data.length,'empty source')
    const first=data[0].geometry
    if(name==='PulseLinkLayer'){
      ensure(opts.lineColors instanceof Array&&opts.lineWidth instanceof Array,'link arrays')
      ensure(first.coordinates.length===2,'demand must have two endpoints')
    }
    if(name==='PulseLineLayer')ensure(first.type==='LineString','real lines')
    if(name==='HeatMapLayer'){
      ensure(opts.opacity instanceof Array&&opts.unit==='meter','heat style')
      s.max=opts.max
      s.heatTotal=data.reduce((n,item,i)=>n+opts.value(i+1000,item),0)
    }
    if(name==='PrismLayer'){
      s.height=opts.height(1000,data[0])
      ensure(opts.topColor(1000,data[0])===data[0].properties.color,'prism property')
    }
    if(name==='ScatterLayer')pair(opts.size(0,data[0]))
  }
  destroy(){s.destroyed.push(name)}
 }
}
"""

def verify(browser, origin, flat=False, graphics_failure=False):
    page=browser.new_page(viewport={"width":1440,"height":900}, reduced_motion="reduce", service_workers="block")
    page.set_default_timeout(5500)
    errors=[]
    web_searches=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    def intercept(r):
        url=r.request.url
        if url.startswith(origin+"/"):
            if url == origin+"/api/amap/search":
                web_searches.append(r.request.post_data_json.get("keywords"))
            return r.continue_()
        if url.startswith("https://webapi.amap.com/"):
            if "/loca?" in url:
                if flat:
                    return r.abort()
                return r.fulfill(content_type="application/javascript",body="(()=>{"+LOCA+"})()")
            return r.fulfill(content_type="application/javascript",body=SDK.replace("window.___onAPILoaded()",ADAPTER))
        errors.append("unexpected external request")
        r.abort()
    page.route("**/*",intercept)
    page.goto(origin + ("&" if "?" in origin else "?") + "workspace=1")
    if flat:
        page.evaluate("window.flatOnly=true")
    if graphics_failure:
        page.evaluate("window.graphicsFail=true")
    def click(css):
        page.locator(css).first.click()
    def byname(name):
        page.get_by_role("button", name=name,exact=True).first.click()
    def audit(expr):
        return page.evaluate("()=>{const a=document.querySelector('.live-base iframe').contentWindow.audit;return "+expr+"}")
    def wait(expr):
        page.wait_for_function("()=>{const a=document.querySelector('.live-base iframe').contentWindow.audit;return "+expr+"}")
    def active():
        return audit("a.active.map(x=>x.kind)")
    def topic(label,kind=None):
        byname(label)
        if kind:
            wait("a.layers.some(x=>x.name==='"+kind+"')")
    mode=page.locator(".sample")
    mode.click()
    form=page.locator(".online-form")
    for label,value in [("Web 服务 Key","web-ok"),("JS API Key","js-map"),("JS 安全密钥","security-js-map")]:
        form.get_by_label(label,exact=True).fill(value)
    form.locator(".online-toggle").click()
    form.get_by_label("检索半径（米）").fill("800")
    with page.expect_response(origin+"/api/analyze") as response:
        form.locator(".primary").click()
    events=[json.loads(line) for line in response.value.text().splitlines()]
    assert sum("preview" in e for e in events)==1 and events[-1]["data"]["network"]["sampled"]["A"]
    expect(mode).to_have_text("在线演示")
    expect(page.locator(".site-card.selected")).to_contain_text("500 米同业 1 家")
    if graphics_failure:
        assert audit("a.graphicsFailed") and audit("a.init.viewMode")=="2D"
        expect(page.locator(".mapview")).to_have_attribute("data-loca","ready")
        topic("需求热力","HeatMapLayer")
        assert not errors and not audit("a.errors")
        page.close()
        print("PASS renderer initialization error, 2D retry with Loca")
        return
    if flat:
        assert audit("a.init.viewMode")== "2D" and "Buildings" not in active()
        expect(page.locator(".mapview")).to_have_attribute("data-loca","fallback")
        topic("需求热力")
        expect(page.locator(".map-overlay ellipse")).to_have_count(2)
        expect(page.locator(".scene-legend")).to_contain_text("简化图层")
        assert not errors
        page.close()
        print("PASS 2D, Loca unavailable, SVG fallback")
        return
    expect(page.locator(".mapview")).to_have_attribute("data-loca","ready")
    assert audit("a.init.viewMode")=="3D" and audit("a.init.pitch")==50 and audit("a.init.rotation")==-15
    assert audit("a.scale")=="Scale" and "Buildings" in active()
    byname("街区近景")
    assert audit("a.zoom")>=17 and audit("a.pitch")>0
    byname("切换二维俯视")
    assert audit("a.pitch")==0 and audit("a.rotation")==0
    byname("切换三维视角")
    byname("指北复位")
    assert audit("a.pitch")>0 and audit("a.rotation")==0
    byname("卫星影像")
    assert {"Satellite","RoadNet"}.issubset(active())
    byname("卫星影像")
    assert "Satellite" not in active() and "RoadNet" not in active()
    topic("需求热力","HeatMapLayer")
    assert audit("a.heatTotal")==1
    byname("实勘")
    page.get_by_label("M1 第 1 段人次").fill("32")
    page.get_by_label("M1 第 3 段人次").fill("108")
    byname("查看分时热力")
    wait("a.heatTotal===32")
    assert audit("a.max")==108
    byname("18:00")
    wait("a.heatTotal===108")
    assert audit("a.max")==108
    byname("全部")
    wait("a.heatTotal===1&&a.max===0.5")
    byname("未覆盖")
    expect(page.locator(".scene-legend")).to_contain_text("0 条样本")
    topic("点位价值","PrismLayer")
    assert audit("a.height")>0
    topic("竞品分布","ScatterLayer")
    assert active().count("Circle")==1
    topic("周边配套","ScatterLayer")
    assert active().count("Circle")==1
    expect(page.locator(".pin.amenities")).to_have_count(2)
    topic("方案差异","PulseLinkLayer")
    assert "Circle" not in active()
    topic("需求流向","PulseLinkLayer")
    assert not audit("a.animated")
    page.emulate_media(reduced_motion="no-preference")
    wait("a.animated")
    click("nav button[data-view=lab]")
    wait("!a.animated")
    click("nav button[data-view=desk]")
    wait("a.animated")
    click(".scene-legend .legend-title button")
    with page.expect_request(origin+"/api/route") as route:
        click(".scene-list>button")
    assert route.value.post_data_json["compareDirect"]
    expect(page.locator(".route-workbench[open]")).to_contain_text("人行横道")
    expect(page.locator(".route-workbench[open]")).to_contain_text("灰色虚线")
    assert active().count("Polyline")==3
    assert audit("a.active.some(x=>x.options.strokeStyle==='dashed'&&x.options.path.length===3)")
    wait("a.layers.some(x=>x.name==='PulseLineLayer')")
    page.keyboard.press("Escape")
    wait("!a.active.some(x=>x.kind==='Polyline')")
    page.emulate_media(reduced_motion="reduce")
    topic("选址总览","ScatterLayer")
    assert not audit("a.animated")
    assert all(name in audit("a.destroyed") for name in ("HeatMapLayer","PulseLinkLayer","PulseLineLayer","PrismLayer"))

    byname("探索地点")
    wait("a.layers.length===0")
    field=page.get_by_label("地点关键词")
    field.fill("提示")
    page.locator(".poi-tips button").first.click()
    expect(page.locator(".poi-results>button")).to_have_count(1)
    wait("a.active.some(x=>x.kind==='Marker')")
    assert audit("a.places.at(-1)")=="city" and audit("a.opts.pageSize")==10
    byname("下一页")
    expect(page.locator(".poi-results")).to_contain_text("2 店")
    assert audit("a.opts.pageIndex")==2
    byname("周边")
    byname("执行地点检索")
    expect(page.locator(".poi-results>button")).to_have_count(1)
    assert audit("a.places.at(-1)")=="nearby" and audit("a.radius")==500
    assert "Marker" in active() and "Circle" in active()
    byname("视野")
    byname("执行地点检索")
    expect(page.locator(".poi-results>button")).to_have_count(1)
    assert audit("a.places.at(-1)")=="shape" and "Polygon" in active()
    page.frame_locator(".live-base iframe").get_by_role("button",name="查看 提示咖啡 1 店").click()
    expect(page.locator(".poi-place")).to_contain_text("4.7 分")
    byname("导航入口")
    wait("a.active.some(x=>x.kind==='Marker'&&x.options.position[0]===120.00365)")
    byname("POI 坐标")
    wait("a.active.some(x=>x.kind==='Marker'&&x.options.position[0]===120.003)")
    byname("导航入口")
    byname("加入候选")
    expect(page.locator("dialog[open]")).to_contain_text("120.003650, 30.000100")
    page.keyboard.press("Escape")
    byname("探索地点")
    field.fill("提示")
    byname("执行地点检索")
    click(".poi-results>button")
    byname("返回检索列表")
    byname("城市")
    field.fill("限流")
    byname("执行地点检索")
    expect(page.locator(".poi-scroll")).to_contain_text("受限")
    for word, message in (("数字配额","受限"), ("数字授权","授权")):
        field.fill(word)
        byname("执行地点检索")
        expect(page.locator(".poi-scroll [role=alert]")).to_contain_text(message)
    assert not web_searches, "JS quota and authorization errors must not trigger paid Web searches"
    field.fill("回退")
    byname("执行地点检索")
    expect(page.locator(".poi-summary")).to_contain_text("高德 Web")
    expect(page.locator(".poi-results")).to_contain_text("联调广场")
    assert web_searches == ["回退"]
    field.fill("延迟")
    byname("执行地点检索")
    field.fill("空结果")
    byname("执行地点检索")
    page.wait_for_timeout(730)
    expect(page.locator(".poi-scroll")).to_contain_text("没有匹配地点")
    expect(page.locator(".poi-results>button")).to_have_count(0)
    byname("关闭地点探索")
    wait("a.layers.some(x=>x.name==='ScatterLayer')")
    assert active()==["Buildings"] and not audit("a.errors"),(active(),audit("a.errors"))
    check_workspace(page,lambda stage:None)
    assert not errors,errors
    page.close()
    print("PASS synthetic SDK, 3D, satellite, all topics, trip legs, POI, fallback and cleanup")


if __name__=="__main__":
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="msedge",headless=True)
        # The local key store outlives a browser page. Each SDK scenario starts
        # with its own temporary data directory and the same empty-key form.
        for options in ({},{"flat":True},{"graphics_failure":True}):
            with local_service() as origin:
                verify(browser,origin,**options)
        browser.close()
