import{lt as e}from"./qF3XMvYw.js";var t=(t=`y`,n)=>r=>{n??=e(t,{y:200,x:30}),function(){let e=document.querySelector(`style[data-overflow-fade-styles]`),t=`
		@property --fade {
			syntax: '<number>';
			initial-value: 0;
			inherits: false;
		}
	`;e?e.textContent=t:((e=document.createElement(`style`)).setAttribute(`data-overflow-fade-styles`,``),e.textContent=t,document.head.appendChild(e))}();let i=`linear-gradient(to ${e(t,{y:`bottom`,x:`right`})}, 
				black calc(100% - ${n}px),
				rgba(0, 0, 0, calc(1 - var(--fade)))
			)`;r.style.maskImage=i,r.style.webkitMaskImage=i,r.style.transition=`--fade 0.1s ease`;let a=({target:i})=>{if(!(i instanceof HTMLElement))return;let a=i.scrollTop,o=i.scrollHeight,s=i.clientHeight,c=i.clientWidth,l=i.scrollLeft,u=i.scrollWidth,d=e(t,{y:o-(a+s),x:u-(l+c)}),f=Math.min(d/n,1);r.style.setProperty(`--fade`,f.toString())};a({target:r});let o=new MutationObserver(()=>{a({target:r})});return o.observe(r,{attributes:!0,childList:!0,subtree:!0,characterData:!0}),r.addEventListener(`scroll`,a),()=>{r.removeEventListener(`scroll`,a),o.disconnect()}};export{t};