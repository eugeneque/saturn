// Чужие правки без перезагрузки страницы: чистые функции объединения (их же проверяют тесты сервера).
(function (root) {
  const key = (b) => JSON.stringify([b.type, b.data, b.tunes || null]);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  /**
   * Трёхстороннее объединение по блокам. base — версия, от которой отталкивались обе стороны, local — то, что сейчас
   * в редакторе, remote — новая версия сервера. Блок, который здесь не трогали, берётся с сервера; изменённый здесь
   * остаётся как есть — сервер сам сольёт его с чужой правкой при отправке, и следующий приход его покажет.
   * untouched(id, block) — дополнительная проверка «не менялся» (редактор нормализует данные при отрисовке).
   */
  function mergeBlocks(base, local, remote, untouched = () => false) {
    const B = new Map(base.map((b) => [b.id, b])), L = new Map(local.map((b) => [b.id, b])), R = new Map(remote.map((b) => [b.id, b]));
    const clean = (id) => { const l = L.get(id), b = B.get(id); return !!b && !!l && (key(l) === key(b) || untouched(id, l)); };
    const result = new Map();
    for (const id of new Set([...R.keys(), ...L.keys()])) {
      const b = B.get(id), l = L.get(id), r = R.get(id);
      let value;
      if (!b) value = l || r;                       // новый блок — с любой стороны
      else if (!l) value = undefined;               // удалён здесь
      else if (!r) value = clean(id) ? undefined : l; // удалён у соавтора: оставляем, только если здесь его правили
      else value = clean(id) ? r : l;
      if (value) result.set(id, value);
    }
    // Порядок: соавтора, если здесь блоки не переставляли; новые блоки — после ближайшего предыдущего.
    const common = (doc) => doc.map((b) => b.id).filter((id) => B.has(id) && L.has(id) && R.has(id));
    const order0 = common(base), movedHere = !same(common(local), order0), movedThere = !same(common(remote), order0);
    const docs = movedHere && !movedThere ? [local, remote] : [remote, local];
    const order = [];
    for (const doc of docs) {
      let last = -1;
      for (const { id } of doc) {
        if (!result.has(id)) continue;
        const at = order.indexOf(id);
        if (at >= 0) last = at; else { order.splice(last + 1, 0, id); last++; }
      }
    }
    return order.map((id) => result.get(id));
  }

  /** Где окажется позиция pos строки before после замены на after: курсор соавтора не сдвигает чужие правки. */
  function shift(before, after, pos) {
    let from = 0;
    while (from < before.length && from < after.length && before[from] === after[from]) from++;
    let end = before.length, endAfter = after.length;
    while (end > from && endAfter > from && before[end - 1] === after[endAfter - 1]) { end--; endAfter--; }
    if (pos <= from) return pos;
    if (pos >= end) return pos + (endAfter - end);
    return endAfter;
  }

  const api = { mergeBlocks, shift, blockKey: key };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SaturnRemote = api;
})(typeof window === 'undefined' ? globalThis : window);
