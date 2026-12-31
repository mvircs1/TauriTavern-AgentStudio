// As abas redesenham o conteúdo inteiro a cada mudança. Isto guarda onde a pessoa estava (rolagem e seções abertas)
// e devolve depois do desenho, para a tela não pular.

export class ViewKeeper {
    /** @param {HTMLElement} root elemento que não é redesenhado */
    constructor(root) {
        this.root = root;
        /** chave → rolagem */
        this.tops = new Map();
        /** chave → elemento que rola, já desenhado */
        this.live = new Map();
        this.open = new Map();
        // Com a aba escondida o navegador diz que a rolagem é 0: por isso ela é anotada enquanto acontece.
        root.addEventListener('scroll', event => {
            for (const [key, element] of this.live) if (element === event.target) this.note(key, element);
        }, true);
    }

    note(key, element) {
        if (element.isConnected && element.clientHeight > 0) this.tops.set(key, element.scrollTop);
    }

    /** Antes de redesenhar. */
    save() {
        for (const [key, element] of this.live) this.note(key, element);
        this.live.clear();
        for (const details of this.root.querySelectorAll('details[data-keep]')) this.open.set(details.dataset.keep, details.open);
    }

    /** Depois de redesenhar: `key` diz o que está na tela (cada ficha tem a sua rolagem). */
    restore(key, element) {
        if (!element) return;
        for (const details of element.querySelectorAll('details[data-keep]')) if (this.open.has(details.dataset.keep)) details.open = this.open.get(details.dataset.keep);
        this.live.set(key, element);
        element.scrollTop = this.tops.get(key) ?? 0;
    }

    /** Na próxima vez, começa do alto. */
    forget(key) {
        this.tops.delete(key);
    }
}
