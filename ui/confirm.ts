import {esc} from './graph-view';
/** Asks before something that cannot be undone. True only when the user presses the action button. */
export function confirmAction(title:string,text:string,action:string):Promise<boolean> {
    const dialog=document.createElement('dialog');
    dialog.className='confirm-dialog';dialog.setAttribute('aria-label',title);
    dialog.innerHTML=`<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="confirm-actions"><button class="secondary" autofocus>Cancel</button><button class="danger">${esc(action)}</button></div>`;
    dialog.querySelector('.secondary')!.addEventListener('click',()=>dialog.close());
    dialog.querySelector('.danger')!.addEventListener('click',()=>dialog.close('yes'));
    document.querySelector('#app')!.append(dialog);dialog.showModal();
    return new Promise(resolve=>dialog.addEventListener('close',()=>{dialog.remove();resolve(dialog.returnValue==='yes');}));
}
