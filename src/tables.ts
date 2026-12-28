import Papa from 'papaparse'
import {unzipSync,strFromU8} from 'fflate'
import type {RawRow} from './sourceData'

export function tableRows(table:string[][]):RawRow[]{
 const [first,...rest]=table
 const names=first?.map(x=>x.trim())??[]
 if(!names.length||!rest.length||rest.length>5000||names.length>80||names.length*rest.length>150000)
   throw Error('请提供表头和 1 至 5000 条数据，最多 80 列、15 万个单元格')
 if(names.some(n=>!n||n.length>100)||new Set(names).size!==names.length)throw Error('表头请填写不同的列名，不能留空')
 return rest.map((cells,i)=>{
   if(cells.some(v=>v.length>4000))throw Error('第 '+(i+2)+' 行的单元格超过 4000 字')
   if(cells.length>names.length)throw Error('第 '+(i+2)+' 行超出了表头')
   return Object.fromEntries(names.map((n,j)=>[n,cells[j]??'']))
 })
}
function workbook(buffer:ArrayBuffer){
 let left=16*1024*1024
 const parts=unzipSync(new Uint8Array(buffer),{filter:entry=>{
   if(!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/sheet\d+\.xml)$/.test(entry.name))return false
   left-=entry.originalSize
   if(left<0)throw Error('工作簿太大，请仅保留需要的数据后导入')
   return true
 }})
 const xml=(name:string)=>{
   const body=parts[name]
   if(!body)return
   const text=strFromU8(body)
   if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error('工作簿含不支持的声明')
   const doc=new DOMParser().parseFromString(text,'application/xml')
   if(doc.querySelector('parsererror'))throw Error('无法读取工作簿，请重新另存为 .xlsx')
   return doc
 }
 const book=xml('xl/workbook.xml')
 const id=book?.querySelector('sheet')?.getAttribute('r:id')
 const target=[...xml('xl/_rels/workbook.xml.rels')?.querySelectorAll('Relationship')??[]]
  .find(el=>el.getAttribute('Id')===id)?.getAttribute('Target')??'worksheets/sheet1.xml'
 const sheet=xml(target.startsWith('/')?target.slice(1):'xl/'+target)
 if(!sheet)throw Error('未找到第一张工作表')
 const shared=[...xml('xl/sharedStrings.xml')?.querySelectorAll('si')??[]].map(el=>el.textContent??'')
 const styles=xml('xl/styles.xml')
 const dateIds=new Set(['14','15','16','17','22','27','28','29','30','31','34','35','36','50','51','52','53','54','55','56','57','58'])
 const timeIds=new Set(['18','19','20','21','32','33','45','47'])
 const percentIds=new Set(['9','10'])
 styles?.querySelectorAll('numFmt').forEach(el=>{
   const id=el.getAttribute('numFmtId')??''
   const code=(el.getAttribute('formatCode')??'').replace(/"[^"]*"|\\./g,'')
   if(/y{2,}|d{1,2}[-\/]m|m{1,2}[-\/]d/i.test(code))dateIds.add(id)
   else if(/h{1,2}:m/i.test(code))timeIds.add(id)
   else if(code.includes('%'))percentIds.add(id)
 })
 const formats=[...styles?.querySelectorAll('cellXfs>xf')??[]].map(el=>el.getAttribute('numFmtId')??'')
 const epoch=['1','true'].includes(book?.querySelector('workbookPr')?.getAttribute('date1904')??'')?24107:25569
 const matrix:string[][]=[]
 let cells=0
 for(const row of sheet.querySelectorAll('sheetData>row')){
   const values:string[]=[]
   for(const cell of row.querySelectorAll('c')){
     const column=cell.getAttribute('r')?.match(/^[A-Z]+/)?.[0]
     const index=column?[...column].reduce((n,ch)=>n*26+ch.charCodeAt(0)-64,0)-1:values.length
     const type=cell.getAttribute('t')
     let v=cell.querySelector('v')?.textContent??''
     if(cell.querySelector('f')&&!v)throw Error('公式没有缓存值，请复制为数值后重试')
     if(type==='e')throw Error('表格含错误值，请修正后再试')
     if(type==='s')v=shared[Number(v)]??''
     if(type==='inlineStr')v=cell.querySelector('is')?.textContent??''
     if(type==='d'&&/^\d{4}-\d{2}-\d{2}T/.test(v))v=v.slice(0,10)
     if(v&&(!type||type==='n')){
       const fmt=formats[Number(cell.getAttribute('s'))]
       const n=Number(v)
       if(dateIds.has(fmt))v=new Date((Math.floor(n)-epoch)*86400000).toISOString().slice(0,10)
       else if(timeIds.has(fmt)){
         const seconds=Math.round(n*86400)
         if(seconds<0||seconds>=86400)throw Error('时间请使用一天内的时刻')
         v=new Date(seconds*1000).toISOString().slice(11,seconds%60?19:16)
       }else if(percentIds.has(fmt))v=String(Number((n*100).toPrecision(14)))
     }
     if(!v.trim())continue
     if(++cells>150000||index>=80||v.length>4000)throw Error('表格过大或有超长单元格，请精简后导入')
     while(values.length<index)values.push('')
     values[index]=v
   }
   if(values.length)matrix.push(values)
 }
 return tableRows(matrix)
}
export async function readTable(file:File){
 if(file.size>2*1024*1024)throw Error('请选择 2 MB 以内的表格')
 if(/\.xlsx$/i.test(file.name)){
   try{return workbook(await file.arrayBuffer())}
   catch(e){throw Error('Excel 读取失败，请检查第一张工作表。'+(e as Error).message)}
 }
 if(!/\.csv$/i.test(file.name))throw Error('支持 .xlsx 和 UTF-8 .csv 文件')
 const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
 const table=Papa.parse<string[]>(text,{delimiter:',',skipEmptyLines:'greedy'})
 if(table.errors.length)throw Error('请核对 CSV 引号、逗号与编码')
 return tableRows(table.data)
}
