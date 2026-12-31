// Quote and footfall validation also runs on the home and field pages.
// It needs the same city matching rules without loading the place directory.
export const cityKey=(name:string)=>name.trim().replace(/市$/,'')
export const sameCity=(a:string,b:string)=>cityKey(a)===cityKey(b)
