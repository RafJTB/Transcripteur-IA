// Faux Supabase Realtime entre les pages d'un même navigateur : seule la mise en relation est imitée,
// la liaison audio (WebRTC) entre les deux pages est vraie. Chaque message est noté dans window.__relayed.
(() => {
  window.__relayed = [];
  window.__microClient = {
    channel(name) {
      const bc = new BroadcastChannel(name);
      let hear = () => {};
      return {
        bc,
        on(_type, _filter, cb) { hear = cb; return this; },
        subscribe(cb) { bc.onmessage = (e) => { window.__relayed.push(JSON.stringify(e.data)); hear(e.data); }; setTimeout(() => cb(localStorage.getItem('mock.rt.down') ? 'CHANNEL_ERROR' : 'SUBSCRIBED'), 20); return this; },
        async send(m) { bc.postMessage({ payload: m.payload }); return 'ok'; },
      };
    },
    removeChannel(ch) { ch.bc.onmessage = null; ch.bc.close(); },
  };
})();
