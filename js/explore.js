const feed = document.querySelector('#shorts-feed');
const tabs = document.querySelectorAll('[data-query]');

function escapeHtml(value) { const el = document.createElement('div'); el.textContent = value; return el.innerHTML; }
function card(video) {
  return `<article class="short">
    <iframe src="https://www.youtube.com/embed/${video.id}?playsinline=1&rel=0&modestbranding=1" title="${escapeHtml(video.title)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>
    <div class="short-info"><b>${escapeHtml(video.channel)}</b><p>${escapeHtml(video.title)}</p></div>
    <div class="short-actions"><button aria-label="Like">♡</button><button aria-label="Comment">◌</button><button aria-label="Share">↗</button></div>
  </article>`;
}
async function loadShorts(query) {
  feed.innerHTML = '<div class="feed-message"><p>Finding fresh dance and singing reels…</p></div>';
  try {
    const response = await fetch(`/api/youtube-shorts?query=${encodeURIComponent(query)}`);
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new Error('The YouTube endpoint returned a web page, not video data. Open this app through http://localhost:3000, not Live Server.');
    }
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Videos could not load.');
    feed.innerHTML = data.videos.length ? data.videos.map(card).join('') : '<div class="feed-message"><p>No embeddable shorts were found. Try another category.</p></div>';
  } catch (error) {
    feed.innerHTML = `<div class="feed-message"><div><b>Connect YouTube to load the feed</b><p>${escapeHtml(error.message)}</p><p>Start the project through <code>node server.js</code> with <code>YOUTUBE_API_KEY</code> set.</p></div></div>`;
  }
}
tabs.forEach(tab => tab.addEventListener('click', () => { tabs.forEach(item => item.classList.toggle('active', item === tab)); loadShorts(tab.dataset.query); }));

// A sidebar hashtag link (e.g. /explore?query=Dance) lands here with a specific
// term to search — skip the default tab in that case.
const initialQuery = new URLSearchParams(location.search).get('query');
if (initialQuery) {
  tabs.forEach(item => item.classList.remove('active'));
  loadShorts(initialQuery);
} else {
  loadShorts('dance');
}
