import {esc} from './graph-view';
/** Shows a question with a button for each answer. Undefined when the user closes it without choosing. */
export function ask<T extends string>(title:string,text:string,answers:readonly (readonly [value:T,label:string,style:'primary'|'secondary'|'danger'])[]):Promise<T|undefined> {
    const dialog=document.createElement('dialog'),safe=answers.filter(([,,style])=>style!=='danger').at(-1);
    dialog.className='confirm-dialog';dialog.setAttribute('aria-label',title);
    dialog.innerHTML=`<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="confirm-actions">${answers.map(answer=>`<button class="${answer[2]}" ${answer===safe?'autofocus':''}>${esc(answer[1])}</button>`).join('')}</div>`;
    dialog.querySelectorAll('button').forEach((button,i)=>button.addEventListener('click',()=>dialog.close(answers[i][0])));
    document.querySelector('#app')!.append(dialog);dialog.showModal();
    return new Promise(resolve=>dialog.addEventListener('close',()=>{dialog.remove();resolve(answers.find(([value])=>value===dialog.returnValue)?.[0]);}));
}
/** Asks before something that cannot be undone. True only when the user presses the action button. */
export const confirmAction=async(title:string,text:string,action:string)=>await ask(title,text,[['cancel','Cancel','secondary'],['yes',action,'danger']])==='yes';
