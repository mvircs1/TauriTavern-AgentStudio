// A tela não pode pular quando uma aba é redesenhada.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { ViewKeeper } = await import('../src/view-keeper.js');

/** Um elemento que rola, com o mínimo que o ViewKeeper usa. Escondido, o navegador diz altura e rolagem 0. */
function fakeScroller({ details = [], hidden = false } = {}) {
    let top = 0;
    return {
        isConnected: true, hidden, details,
        get clientHeight() { return this.hidden ? 0 : 500; },
        get scrollTop() { return this.hidden ? 0 : top; },
        set scrollTop(value) { if (!this.hidden) top = value; },
        querySelectorAll() { return this.details; },
    };
}

function fakeRoot() {
    const root = { listener: null, details: [], addEventListener(type, listener) { if (type === 'scroll') this.listener = listener; }, querySelectorAll() { return this.details; } };
    const keeper = new ViewKeeper(root);
    let current = null;
    const paint = (key, options) => {
        keeper.save();
        if (current) current.isConnected = false;
        current = fakeScroller(options);
        root.details = current.details;
        keeper.restore(key, current);
        return current;
    };
    const scroll = (element, top) => { element.scrollTop = top; root.listener({ target: element }); };
    return { keeper, paint, scroll };
}

describe('rolagem ao redesenhar', () => {
    test('redesenhar mantém o lugar; cada ficha tem o seu', () => {
        const { keeper, paint, scroll } = fakeRoot();
        scroll(paint('sheet:a'), 300);
        assert.equal(paint('sheet:a').scrollTop, 300);
        const other = paint('sheet:b');
        assert.equal(other.scrollTop, 0, 'outra ficha começa do alto');
        scroll(other, 80);
        assert.equal(paint('sheet:a').scrollTop, 300);
        assert.equal(paint('sheet:b').scrollTop, 80);
        keeper.forget('sheet:a');
        assert.equal(paint('sheet:a').scrollTop, 0);
    });

    test('vale a rolagem do instante, mesmo antes de o navegador avisar', () => {
        const { paint } = fakeRoot();
        paint('sheet:a').scrollTop = 120;
        assert.equal(paint('sheet:a').scrollTop, 120);
    });

    test('mudança com a aba escondida não zera o lugar', () => {
        const { paint, scroll } = fakeRoot();
        const first = paint('sheet:a');
        scroll(first, 300);
        first.hidden = true;
        paint('sheet:a', { hidden: true });
        assert.equal(paint('sheet:a').scrollTop, 300);
    });

    test('seções que a pessoa abriu continuam abertas', () => {
        const { paint } = fakeRoot();
        const section = () => ({ dataset: { keep: 'own-forms' }, open: false });
        paint('power', { details: [section()] }).details[0].open = true;
        const again = paint('power', { details: [section()] });
        assert.equal(again.details[0].open, true);
        again.details[0].open = false;
        assert.equal(paint('power', { details: [section()] }).details[0].open, false);
    });
});
