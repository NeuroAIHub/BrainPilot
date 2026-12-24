export function add(parent,tag,text,cls){
  const node=document.createElement(tag)
  if(text!==undefined)node.textContent=text
  if(cls)node.className=cls
  parent.append(node)
  return node
}
export const line=root=>add(root,'div',undefined,'bp-line')
export function button(parent,text,run,cls){
  const btn=add(parent,'button',text,cls)
  btn.type='button'
  btn.onclick=run
  return btn
}
export function select(parent,label,items,index,run){
  const node=add(parent,'select')
  node.setAttribute('aria-label',label)
  items.forEach(name=>add(node,'option',name))
  node.selectedIndex=index
  node.onchange=()=>run(node.selectedIndex)
  return node
}
