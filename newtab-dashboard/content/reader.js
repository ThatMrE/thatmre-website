// Runs only on a site switched on in settings, and only reports the follower count on your own profile page.
(async () => {
  const network = { 'x.com': 'x', 'www.instagram.com': 'instagram' }[location.hostname];
  const { settings } = await chrome.storage.local.get('settings');
  const handle = settings?.social?.[network]?.toLowerCase();
  if (!handle || !settings.autoRead?.[network]) return;

  const read = () => {
    if (network === 'x') {
      for (const a of document.querySelectorAll('a[href$="/verified_followers"], a[href$="/followers"]')) {
        if (a.pathname.toLowerCase().startsWith(`/${handle}/`)) return parseFollowers(a.textContent);
      }
      return null;
    }
    for (const el of document.querySelectorAll('header a, header li, header button, header span')) {
      if (!/followers/i.test(el.textContent)) continue;
      // Instagram shortens the visible number and keeps the exact one in a title attribute.
      const exact = el.querySelector('span[title]')?.title;
      const found = parseFollowers(exact ? `${exact} followers` : el.textContent);
      if (found) return found;
    }
    return null;
  };

  // Both sites change page without reloading, so look again whenever the address changes.
  let reported = '';
  const timer = setInterval(() => {
    if (!chrome.runtime?.id) return clearInterval(timer); // extension was reloaded
    if (location.pathname.split('/')[1].toLowerCase() !== handle) { reported = ''; return; }
    if (document.hidden || reported === location.pathname) return;
    const found = read();
    if (!found) return;
    reported = location.pathname;
    chrome.runtime.sendMessage({ type: 'followersSeen', network, ...found }).catch(() => {});
  }, 2000);
})();
