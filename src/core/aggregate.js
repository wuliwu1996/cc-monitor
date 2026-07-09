// @ts-check

/**
 * 把同一 tick 内多个会话的边沿事件聚合计数，供上层「同类只发一次通知」。
 * @param {Array<{sid:string, project?:string, kind:'done'|'error'|'permission'}>} perSession
 * @returns {{done:number, error:number, permission:number}}
 */
function aggregateEvents(perSession) {
  const counts = { done: 0, error: 0, permission: 0 };
  for (const e of perSession || []) {
    if (e && counts[e.kind] != null) counts[e.kind]++;
  }
  return counts;
}

module.exports = { aggregateEvents };
