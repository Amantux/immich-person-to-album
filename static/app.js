const $ = id => document.getElementById(id)

let state = { users: [], sync: { errors: [] } }
let userIndex = 0
let people = []
let albums = []
let editing = null // index of the rule being edited, or -1 for a new rule
let included = new Set()
let excluded = new Set()

function el (tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children)
  return node
}

function button (label, onClick, className = 'secondary') {
  return el('button', { type: 'button', className, onclick: onClick }, label)
}

function say (message, isError) {
  const box = $('message')
  box.hidden = !message
  box.textContent = message || ''
  box.classList.toggle('error', !!isError)
  if (message) box.scrollIntoView({ block: 'nearest' })
}

async function api (method, url, body) {
  const response = await fetch('/api/' + url, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'person-to-album' },
    body: body && JSON.stringify(body)
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || 'Request failed with status ' + response.status)
  return data
}

/** Run an action and show its result or error */
async function attempt (action, success) {
  say('')
  try {
    await action()
    if (success) say(success)
  } catch (error) {
    say(error.message, true)
  }
}

const userName = (user, i) => user.name || 'User ' + (i + 1)

function render () {
  userIndex = Math.min(userIndex, Math.max(state.users.length - 1, 0))

  $('users').replaceChildren(...state.users.map((user, i) => el('li', {},
    el('span', {}, `${userName(user, i)} (key ${user.keyHint})`),
    button('Test', () => attempt(() => api('POST', 'test', { user: i }), 'The key works.')),
    button('Replace key', () => {
      const apiKey = prompt('New API key for ' + userName(user, i))
      if (apiKey) attempt(async () => update(await api('PUT', 'users/' + i, { name: user.name, apiKey })), 'Key replaced.')
    }),
    button('Delete', () => {
      if (!confirm(`Delete ${userName(user, i)} and its rules?`)) return
      attempt(async () => {
        closeRule()
        update(await api('DELETE', 'users/' + i))
        await loadLibrary()
      }, 'Deleted.')
    }, 'danger')
  )))

  $('user-select').replaceChildren(...state.users.map((user, i) => el('option', { value: i }, userName(user, i))))
  $('user-select').value = userIndex
  renderRules()

  const { sync } = state
  $('sync-status').textContent = sync.running ? 'Syncing…' : sync.lastFinished ? 'Last sync finished ' + new Date(sync.lastFinished).toLocaleString() : 'No sync has finished yet.'
  $('sync-errors').replaceChildren(...sync.errors.map(x => el('li', {}, x)))

  for (const control of document.querySelectorAll('#settings-form button[type=submit], #user-form button[type=submit], #users button:not(:first-of-type), #rules button, #new-rule, #rule-form button[type=submit]')) {
    control.disabled = !!state.readOnly
  }
  $('new-rule').disabled = !!state.readOnly || !state.users.length
}

const albumName = id => albums.find(x => x.id === id)?.name || id
const personName = id => people.find(x => x.id === id)?.name || 'Unnamed ' + id.slice(0, 8)

function renderRules () {
  const links = state.users[userIndex]?.links || []
  $('rules').replaceChildren(...links.map((link, i) => {
    const who = link.personIds.map(personName).join(link.logic === 'AND' ? ' and ' : ' or ')
    const not = (link.excludePersonIds || []).map(personName)
    return el('li', {},
      el('span', {}, `${link.description ? link.description + ': ' : ''}${who}${not.length ? ', excluding ' + not.join(', ') : ''} → ${albumName(link.albumId)}`),
      button('Edit', () => openRule(i)),
      button('Delete', () => {
        if (!confirm('Delete this rule? Photos already in the album stay there.')) return
        attempt(async () => {
          closeRule()
          update(await api('DELETE', `users/${userIndex}/links/${i}`))
        }, 'Rule deleted.')
      }, 'danger'))
  }))
  if (!links.length) $('rules').append(el('li', {}, state.users.length ? 'No rules yet.' : 'Add an API key first.'))
}

function update (next) {
  state = next
  render()
}

/** The people and albums of the selected user */
async function loadLibrary () {
  people = []
  albums = []
  if (state.users.length && state.immichServer) {
    [{ people }, { albums }] = await Promise.all([api('GET', `users/${userIndex}/people`), api('GET', `users/${userIndex}/albums`)])
    people.sort((a, b) => (!a.name - !b.name) || a.name.localeCompare(b.name))
  }
  render()
}

function renderFaces () {
  const filter = $('filter').value.toLowerCase()
  // Keep the people of the rule visible even when Immich does not list them
  const unlisted = [...included, ...excluded].filter(id => !people.some(x => x.id === id)).map(id => ({ id, name: '' }))
  const shown = [...unlisted, ...people].filter(x => personName(x.id).toLowerCase().includes(filter))
  $('faces').replaceChildren(...shown.map(person => {
    const mode = () => included.has(person.id) ? 'include' : excluded.has(person.id) ? 'exclude' : ''
    const label = el('span', { className: 'face-mode' })
    const face = el('button', { type: 'button', className: 'face' },
      el('img', { className: 'face-thumb', alt: '', loading: 'lazy', src: `/api/users/${userIndex}/people/${encodeURIComponent(person.id)}/thumbnail` }),
      el('span', { className: 'face-name' }, personName(person.id)),
      label)
    const paint = () => {
      face.dataset.mode = mode()
      label.textContent = mode() === 'include' ? '✓ Included' : mode() === 'exclude' ? '✕ Excluded' : ''
    }
    face.onclick = () => {
      if (included.delete(person.id)) excluded.add(person.id)
      else if (!excluded.delete(person.id)) included.add(person.id)
      paint()
    }
    paint()
    return el('li', {}, face)
  }))
  if (!shown.length) $('faces').append(el('li', {}, 'No people found.'))
}

function openRule (index) {
  attempt(async () => {
    await loadLibrary()
    const link = state.users[userIndex].links[index] || {}
    editing = index
    included = new Set(link.personIds || [])
    excluded = new Set(link.excludePersonIds || [])
    $('rule-title').textContent = index < 0 ? 'New rule' : 'Edit rule'
    $('description').value = link.description || ''
    const options = albums.map(x => el('option', { value: x.id }, x.name || 'Untitled album'))
    if (link.albumId && !albums.some(x => x.id === link.albumId)) options.push(el('option', { value: link.albumId }, link.albumId))
    $('album').replaceChildren(el('option', { value: '' }, albums.length ? 'Choose an album' : 'No albums found: create one in Immich'), ...options)
    $('album').value = link.albumId || ''
    $('logic').value = link.logic || 'OR'
    $('no-others').checked = !!link.noOtherPeople
    $('remove-unmatched').checked = !!link.removeUnmatched
    $('filter').value = ''
    renderFaces()
    $('rule-form').hidden = false
  })
}

function closeRule () {
  editing = null
  $('rule-form').hidden = true
}

$('settings-form').onsubmit = event => {
  event.preventDefault()
  attempt(async () => {
    update(await api('PUT', 'settings', { immichServer: $('server').value, schedule: $('schedule').value }))
    await loadLibrary()
  }, 'Server settings saved.')
}
$('test-server').onclick = () => attempt(() => api('POST', 'test', { immichServer: $('server').value }), 'Immich is reachable.')
$('test-key').onclick = () => attempt(() => api('POST', 'test', { immichServer: $('server').value, apiKey: $('user-key').value }), 'Connected, and the key can read people and albums.')
$('user-form').onsubmit = event => {
  event.preventDefault()
  attempt(async () => {
    update(await api('POST', 'users', { name: $('user-name').value, apiKey: $('user-key').value }))
    $('user-form').reset()
    closeRule()
    userIndex = state.users.length - 1
    await loadLibrary()
  }, 'API key added.')
}
$('user-select').onchange = () => {
  userIndex = Number($('user-select').value)
  closeRule()
  attempt(loadLibrary)
}
$('new-rule').onclick = () => openRule(-1)
$('cancel-rule').onclick = closeRule
$('filter').oninput = renderFaces
$('rule-form').onsubmit = event => {
  event.preventDefault()
  if (!included.size) return say('Include at least one person.', true)
  if ($('remove-unmatched').checked && !confirm('This rule removes your photos from the album when they match no rule, including photos added by hand. Save it?')) return
  const url = `users/${userIndex}/links` + (editing < 0 ? '' : '/' + editing)
  attempt(async () => {
    update(await api(editing < 0 ? 'POST' : 'PUT', url, {
      description: $('description').value,
      albumId: $('album').value,
      personIds: [...included],
      excludePersonIds: [...excluded],
      logic: $('logic').value,
      noOtherPeople: $('no-others').checked,
      removeUnmatched: $('remove-unmatched').checked
    }))
    closeRule()
  }, 'Rule saved. Use "Sync now" to apply it straight away.')
}
$('sync').onclick = () => attempt(async () => update(await api('POST', 'sync')), 'Sync started.')

// Refresh the sync status without touching the forms
setInterval(async () => {
  if (!state.sync.running) return
  try { update(await api('GET', 'state')) } catch (e) { }
}, 2000)

attempt(async () => {
  state = await api('GET', 'state')
  $('server').value = state.immichServer
  $('schedule').value = state.schedule
  render()
  if (state.loadError) say(state.loadError, true)
  else if (state.readOnly) say('The CONFIG environment variable is set, so this page is read-only.')
  const warning = $('message').textContent
  await loadLibrary()
  if (warning) say(warning, !!state.loadError)
})
