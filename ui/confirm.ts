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
/** Asks for a robot name. Undefined when it is closed, empty or unchanged. */
export function askName(title:string,name:string):Promise<string|undefined> {
    const dialog=document.createElement('dialog');
    dialog.className='confirm-dialog';dialog.setAttribute('aria-label',title);
    dialog.innerHTML=`<h2>${esc(title)}</h2><form><input aria-label="Name" maxlength="100" required autofocus value="${esc(name)}"><div class="confirm-actions"><button type="button" class="secondary">Cancel</button><button class="primary">Rename</button></div></form>`;
    const input=dialog.querySelector('input')!;
    dialog.querySelector('form')!.addEventListener('submit',event=>{event.preventDefault();dialog.close(input.value.trim());});
    dialog.querySelector('.secondary')!.addEventListener('click',()=>dialog.close());
    document.querySelector('#app')!.append(dialog);dialog.showModal();input.select();
    return new Promise(resolve=>dialog.addEventListener('close',()=>{dialog.remove();resolve(dialog.returnValue&&dialog.returnValue!==name?dialog.returnValue:undefined);}));
}
