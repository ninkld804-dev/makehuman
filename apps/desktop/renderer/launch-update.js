/**
 * Draws the views that the main process dispatches as `launch-update` events. The page has no channel to the main
 * process: Later and Escape close the window, which lets the launch go on, and neither works once the restart began.
 */
(() => {
  const later = document.getElementById('later')
  const footer = document.getElementById('footer')
  const bar = document.getElementById('bar')
  let view
  const close = () => { if (view !== undefined && !view.restarting) window.close() }
  later.addEventListener('click', close)
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    close()
  })
  document.addEventListener('launch-update', (event) => {
    view = event.detail
    document.documentElement.lang = view.locale
    document.title = view.title
    document.getElementById('status').textContent = view.status
    document.getElementById('detail').textContent = view.detail
    // Without Later and the detail, the status and the bar stay centered in the window.
    footer.hidden = view.restarting
    later.textContent = view.later
    bar.setAttribute('aria-label', view.progressLabel)
    const percent = document.getElementById('percent')
    if (view.percent === undefined) {
      bar.classList.add('indeterminate')
      bar.removeAttribute('aria-valuenow')
      bar.removeAttribute('aria-valuetext')
      percent.textContent = ''
    } else {
      const text = new Intl.NumberFormat(view.locale, { style: 'percent', maximumFractionDigits: 0 }).format(view.percent / 100)
      bar.classList.remove('indeterminate')
      bar.setAttribute('aria-valuenow', String(Math.round(view.percent)))
      bar.setAttribute('aria-valuetext', text)
      document.getElementById('fill').style.width = `${String(view.percent)}%`
      percent.textContent = text
    }
    document.getElementById('content').hidden = false
  })
})()
