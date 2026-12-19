/**
 * The art of the Desktop introduction's welcome step: a game level on a floating island, half finished and half still
 * a blockout, that three.js draws from the viewers' chunk. The line between the two halves follows the pointer and the
 * level turns toward it wherever in the window the pointer is, and the editor's selection moves to the part under it.
 * Where the browser offers no WebGL, when the chunk does not load, and when the browser takes the WebGL context away,
 * the art tells the introduction, which shows its still picture instead.
 */
import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the introduction's `settings.account.onboarding.welcome-art` slot.
import type {} from '@deepseek-ai/dsh-client-ui-settings-account/client'
import type { WelcomeDiorama } from './viewer/index.ts'
import css from './WelcomeArt.module.css'

/** What the introduction passes to its welcome step's art. */
export type WelcomeArtProps = PropsRuntime<'settings.account.onboarding.welcome-art'>

/**
 * @param props - the classes of the art's box and of the page area where it follows the pointer, the palette, whether
 * motion is reduced, and the report that the art cannot draw.
 * @returns that page area, and the art's box with its canvas.
 */
export function WelcomeArt({ className, pointerAreaClassName, colorScheme, reducedMotion, unavailable }: WelcomeArtProps) {
  const boxRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [diorama, setDiorama] = useState<WelcomeDiorama>()
  // The diorama starts with the latest of these; changes reach a started one through the effects below.
  const latest = useRef({ colorScheme, reducedMotion, unavailable })
  latest.current = { colorScheme, reducedMotion, unavailable }

  useEffect(() => {
    let disposed = false
    let created: WelcomeDiorama | undefined
    void import('./viewer/index.ts').then((module) => {
      const canvas = canvasRef.current
      if (disposed || canvas === null) return
      try {
        created = new module.WelcomeDiorama(canvas, {
          colorScheme: latest.current.colorScheme, still: latest.current.reducedMotion, lost: () => { latest.current.unavailable() },
        })
      } catch {
        // Error: three.js could not create a WebGL context, which the browser has turned off or does not offer, or its
        // shaders lack a line that the water's code attaches to.
        latest.current.unavailable()
        return
      }
      setDiorama(created)
    }, () => {
      // The chunk did not load: the introduction shows its still picture.
      if (!disposed) latest.current.unavailable()
    })
    return () => {
      disposed = true
      created?.dispose()
    }
  }, [])

  useEffect(() => { diorama?.setColorScheme(colorScheme) }, [diorama, colorScheme])
  useEffect(() => { diorama?.setStill(reducedMotion) }, [diorama, reducedMotion])

  useEffect(() => {
    const box = boxRef.current
    if (diorama === undefined || box === null) return
    const measure = (): void => {
      const bounds = box.getBoundingClientRect()
      diorama.resize(bounds.width, bounds.height, window.devicePixelRatio)
    }
    // A move to a screen of another pixel density changes the ratio without resizing the box: the query of the old
    // ratio stops matching, and the art measures again and waits on the query of the new one.
    let density: MediaQueryList | undefined
    const followDensity = (): void => {
      measure()
      density?.removeEventListener('change', followDensity)
      density = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
      density.addEventListener('change', followDensity)
    }
    followDensity()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => {
      observer.disconnect()
      density?.removeEventListener('change', followDensity)
    }
  }, [diorama])

  // The diorama follows the pointer anywhere in the window, by the pointer's place relative to the art's box.
  useEffect(() => {
    const box = boxRef.current
    if (diorama === undefined || box === null) return
    const point = (event: PointerEvent): void => {
      const bounds = box.getBoundingClientRect()
      if (bounds.width <= 0 || bounds.height <= 0) return
      diorama.setPointer({
        x: ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
        y: 1 - ((event.clientY - bounds.top) / bounds.height) * 2,
      })
    }
    const leave = (): void => { diorama.setPointer(undefined) }
    // A touch moves no pointer before it presses, and the pointer leaves the page's root when it leaves the window.
    window.addEventListener('pointermove', point)
    window.addEventListener('pointerdown', point)
    document.documentElement.addEventListener('pointerleave', leave)
    return () => {
      window.removeEventListener('pointermove', point)
      window.removeEventListener('pointerdown', point)
      document.documentElement.removeEventListener('pointerleave', leave)
    }
  }, [diorama])

  return <>
    <div className={pointerAreaClassName} aria-hidden="true" data-window-drag-exclude />
    <div ref={boxRef} className={clsx(className, css.root)} aria-hidden="true">
      <canvas ref={canvasRef} className={css.canvas} />
    </div>
  </>
}
