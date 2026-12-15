import loader from '@amap/amap-jsapi-loader'

// The SDK has a single global key and JSONP callback. A disposable, same-origin
// document isolates its lifetime, including callbacks from an abandoned load.
Object.assign(window,{
  _AMapSecurityConfig:{serviceHost:location.origin+'/_AMapService'},
  loadMapSDK:(key:string)=>loader.load({key,version:'2.0',plugins:['AMap.Geocoder','AMap.PlaceSearch','AMap.AutoComplete','AMap.Scale']}),
  async loadCoverage(key:string){
    await loader.load({key,version:'2.0',Loca:{version:'2.0.0'}})
    return (window as any).Loca
  }
})
