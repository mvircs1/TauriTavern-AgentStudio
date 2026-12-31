// Atualiza um pedaço da tela trocando só o que mudou, sem recriar o resto. No celular isso importa: recriar o campo
// em uso fecha o teclado, tira o foco e faz a tela pular. O resultado é sempre igual a escrever o HTML do zero.

const ELEMENT = 1;
const TEXT = 3;

/** Se `old` pode virar `next`: mesmo tipo de elemento, para a mesma coisa (os data-* dizem qual). */
function isSame(old, next) {
    if (old.nodeType !== next.nodeType || old.nodeName !== next.nodeName) return false;
    if (old.nodeType !== ELEMENT) return true;
    const identity = element => [element.getAttribute('type'), (element.getAttribute('class') ?? '').trim().split(/\s+/)[0], ...[...element.attributes].filter(attribute => attribute.name.startsWith('data-')).map(attribute => `${attribute.name}=${attribute.value}`).sort()].join('|');
    return identity(old) === identity(next);
}

function patchAttributes(old, next) {
    for (const { name } of [...old.attributes]) if (!next.hasAttribute(name)) old.removeAttribute(name);
    for (const { name, value } of [...next.attributes]) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
}

/**
 * O que a pessoa vê num campo não segue o HTML depois que ela mexe nele: precisa ser acertado à parte. Lê `next` já,
 * porque a troca dos filhos leva embora o texto e as opções dele; devolve o acerto, para fazer no fim.
 */
function readField(next) {
    if (next.nodeName === 'INPUT' && /^(checkbox|radio)$/.test(next.type)) {
        const checked = next.hasAttribute('checked');
        return old => { old.checked = checked; };
    }
    if (next.nodeName === 'INPUT' || next.nodeName === 'TEXTAREA') {
        const { value } = next;
        return (old, keepValue) => { if (old.value !== value && !keepValue(old)) old.value = value; };
    }
    if (next.nodeName === 'SELECT') {
        const { selectedIndex } = next;
        return old => { if (old.selectedIndex !== selectedIndex) old.selectedIndex = selectedIndex; };
    }
    return null;
}

function patchNode(old, next, keepValue) {
    if (old.nodeType !== ELEMENT) {
        if (old.nodeValue !== next.nodeValue) old.nodeValue = next.nodeValue;
        return;
    }
    const settle = readField(next);
    patchAttributes(old, next);
    patchChildren(old, next, keepValue);
    settle?.(old, keepValue);
}

function patchChildren(parent, next, keepValue) {
    let from = parent.firstChild;
    for (const child of [...next.childNodes]) {
        let match = from;
        if (child.nodeType === TEXT) {
            if (match?.nodeType !== TEXT) match = null;
        } else {
            while (match && !isSame(match, child)) {
                // Nunca joga fora o campo em uso para aproveitar um elemento que vem depois dele.
                match = match.contains(document.activeElement) ? null : match.nextSibling;
            }
        }
        if (!match) {
            parent.insertBefore(child, from);
            continue;
        }
        while (from !== match) {
            const gone = from;
            from = from.nextSibling;
            gone.remove();
        }
        from = match.nextSibling;
        patchNode(match, child, keepValue);
    }
    while (from) {
        const gone = from;
        from = from.nextSibling;
        gone.remove();
    }
}

/**
 * @param {HTMLElement} container
 * @param {string} html
 * @param {{ keepValue?: (field: HTMLElement) => boolean }} [options] keepValue: campo que a pessoa está digitando agora
 */
export function morph(container, html, { keepValue = () => false } = {}) {
    const template = document.createElement('template');
    template.innerHTML = html;
    patchChildren(container, template.content, keepValue);
}
