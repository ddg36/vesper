/* Local pairing UI. The gateway must enforce the credential's profile. */
(() => {
  const $ = id => document.getElementById(id);
  const status = text => { $('pairing-status').textContent = text; };
  const secure = () => location.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const draw = value => {
    const qr = new AuroraQRCode(-1, AuroraQRErrorCorrectLevel.M);
    qr.addData(value);
    qr.make();
    const canvas = $('pairing-qr');
    const size = qr.getModuleCount(), scale = 6, border = 4;
    canvas.width = canvas.height = (size + 2 * border) * scale;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000';
    for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) {
      if (qr.isDark(row, col)) ctx.fillRect((col + border) * scale, (row + border) * scale, scale, scale);
    }
    canvas.hidden = false;
  };
  $('pairing-create').addEventListener('click', async () => {
    try {
      if (!secure()) throw new Error('Use HTTPS before pairing a remote client.');
      const token = $('token').value.trim();
      if (!token) throw new Error('Enter your administrator token first.');
      const scope = $('pairing-scope').value;
      if (scope === 'full' && !confirm('Full control can run commands and change files. Share only with a trusted device. Continue?')) return;
      const response = await fetch('/api/v1/pairings', {
        method: 'POST', cache: 'no-store',
        headers: {'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json'},
        body: JSON.stringify({scope})
      });
      if (!response.ok) throw new Error(`Could not create a pairing (HTTP ${response.status}).`);
      const {code, expires_in} = await response.json();
      const url = new URL('/connect', location.origin);
      url.hash = new URLSearchParams({pair: code}).toString();
      draw(url.href);
      $('pairing-link').value = url.href;
      status(`Valid for ${expires_in} seconds and one use. Anyone scanning it can claim this access.`);
    } catch (err) { status(err.message || 'Could not create a pairing.'); }
  });
  $('pairing-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('pairing-link').value); status('Pairing link copied. Treat it as a credential.'); }
    catch { status('Could not copy the pairing link.'); }
  });
  const adminHeaders = () => {
    if (!secure()) throw new Error('Use HTTPS before managing credentials.');
    const token = $('token').value.trim();
    if (!token) throw new Error('Enter your administrator token first.');
    return {Authorization: `Bearer ${token}`};
  };
  const refreshCredentials = async () => {
    const response = await fetch('/api/v1/pairings', {headers: adminHeaders(), cache: 'no-store'});
    if (!response.ok) throw new Error(`Could not list credentials (HTTP ${response.status}).`);
    const data = await response.json();
    if (!Array.isArray(data.credentials)) throw new Error('Invalid credentials response.');
    const container = $('pairing-credentials');
    container.replaceChildren();
    if (!data.credentials.length) {
      const empty = document.createElement('p');
      empty.textContent = 'No active paired credentials.';
      container.append(empty);
    }
    for (const credential of data.credentials) {
      if (typeof credential.id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(credential.id) ||
          !['read', 'full'].includes(credential.scope) || !Number.isFinite(credential.expires_in)) continue;
      const row = document.createElement('div');
      row.className = 'actions';
      const label = document.createElement('span');
      label.textContent = `${credential.scope} · expires in ${Math.max(0, Math.floor(credential.expires_in))} seconds`;
      const button = document.createElement('button');
      button.className = 'secondary';
      button.textContent = 'Revoke';
      button.addEventListener('click', async () => {
        try {
          const revoked = await fetch(`/api/v1/pairings/${encodeURIComponent(credential.id)}`, {
            method: 'DELETE', headers: adminHeaders(), cache: 'no-store'
          });
          if (!revoked.ok) throw new Error(`Could not revoke credential (HTTP ${revoked.status}).`);
          await refreshCredentials();
          status('Credential revoked.');
        } catch (err) { status(err.message || 'Could not revoke credential.'); }
      });
      row.append(label, button);
      container.append(row);
    }
  };
  $('pairing-refresh').addEventListener('click', async () => {
    try { await refreshCredentials(); status('Active credentials loaded.'); }
    catch (err) { status(err.message || 'Could not list credentials.'); }
  });
  const params = new URLSearchParams(location.hash.slice(1));
  const code = params.get('pair');
  if (code) {
    // Fragments never reach the server. Remove it before any asynchronous work.
    history.replaceState(null, '', location.pathname + location.search);
    (async () => {
      try {
        if (!secure()) throw new Error('Use HTTPS before pairing a remote client.');
        const response = await fetch('/api/v1/pairings/redeem', {
          method: 'POST', cache: 'no-store', headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({code})
        });
        if (!response.ok) throw new Error(`Pairing failed or expired (HTTP ${response.status}).`);
        const result = await response.json();
        $('token').value = result.token;
        $('profile').value = result.scope;
        $('profile').dispatchEvent(new Event('change'));
        status(`Paired with ${result.scope} access for ${result.expires_in} seconds. Copy a client configuration below.`);
      } catch (err) { status(err.message || 'Pairing failed.'); }
    })();
  }
})();
