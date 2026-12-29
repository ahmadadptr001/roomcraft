import { useEffect, useRef, useState } from 'react'
import { api, errorText, RequestError } from './api'
import { example, type Design, type Project, type Stamp } from './domain'

export function useDesign() {
  const [initial] = useState(example)
  const [doc, setDoc] = useState<Design>(initial)
  const [pid, setPid] = useState<string>('')
  const [status, setStatus] = useState<'loading' | 'saved' | 'saving' | 'failed' | 'conflict'>('loading')
  const [error, setError] = useState('')
  const [, tick] = useState(0)
  const cur = useRef(initial),
    stamp = useRef<Stamp | null>(null),
    saved = useRef<Design | null>(null)
  const past = useRef<Design[]>([]),
    future = useRef<Design[]>([])
  const active = useRef<Promise<void> | null>(null)
  const timer = useRef(0)
  const busy = useRef(false)
  const load = (p: Project) => {
    const { id, updated, revision, ...design } = p
    stamp.current = { id, revision, updated }
    cur.current = saved.current = design
    past.current = []
    future.current = []
    setDoc(design)
    setPid(id)
    setStatus('saved')
    setError('')
    try {
      localStorage.setItem('roomcraft.last', id)
    } catch {}
  }
  function report(e: unknown) {
    setError(errorText(e))
    setStatus(e instanceof RequestError && e.code === 409 ? 'conflict' : 'failed')
  }
  async function flush(): Promise<void> {
    window.clearTimeout(timer.current)
    if (active.current) return active.current
    if (!stamp.current) return
    if (cur.current === saved.current) {
      setStatus('saved')
      setError('')
      return
    }
    const run = async () => {
      while (stamp.current && cur.current !== saved.current) {
        const current = cur.current
        const version = stamp.current
        setStatus('saving')
        stamp.current = await api.save(version.id, current, version.revision)
        saved.current = current
      }
      setStatus('saved')
      setError('')
    }
    active.current = run()
      .catch((e) => {
        report(e)
        throw e
      })
      .finally(() => {
        active.current = null
      })
    return active.current
  }
  function write(next: Design) {
    cur.current = next
    setDoc(next)
    tick((x) => x + 1)
    if (stamp.current) {
      setStatus('saving')
      clearTimeout(timer.current)
      timer.current = window.setTimeout(() => void flush().catch(() => {}), 550)
    }
  }
  function change(fn: (previous: Design) => Design) {
    if (busy.current) return
    const next = fn(cur.current)
    if (next === cur.current) return
    past.current = [...past.current.slice(-59), cur.current]
    future.current = []
    write(next)
  }
  function undo() {
    const previous = past.current.pop()
    if (previous) {
      future.current.push(cur.current)
      write(previous)
    }
  }
  function redo() {
    const next = future.current.pop()
    if (next) {
      past.current.push(cur.current)
      write(next)
    }
  }
  async function selectProject(id: string) {
    busy.current = true
    try {
      await flush()
      load(await api.get(id))
    } finally {
      busy.current = false
    }
  }
  async function create(d: Design, asCopy = false) {
    busy.current = true
    try {
      if (!asCopy) await flush()
      else {
        clearTimeout(timer.current)
        await active.current?.catch(() => {})
      }
      const record = await api.create(d)
      load({ ...d, ...record })
    } finally {
      busy.current = false
    }
  }
  async function start() {
    busy.current = true
    setStatus('loading')
    setError('')
    try {
      const list = await api.list()
      let current = ''
      try {
        current = localStorage.getItem('roomcraft.last') || ''
      } catch {}
      if (list.length) load(await api.get(list.find((a) => a.id === current)?.id ?? list[0].id))
      else load({ ...initial, ...(await api.create(initial)) })
    } catch (e) {
      report(e)
    } finally {
      busy.current = false
    }
  }
  useEffect(() => {
    void start()
    function guard(e: BeforeUnloadEvent) {
      if (saved.current !== cur.current && past.current.length + future.current.length > 0) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    function onBlur() {
      if (document.hidden) void flush().catch(() => {})
    }
    window.addEventListener('beforeunload', guard)
    document.addEventListener('visibilitychange', onBlur)
    return () => {
      window.removeEventListener('beforeunload', guard)
      document.removeEventListener('visibilitychange', onBlur)
      clearTimeout(timer.current)
    }
  }, [])
  async function retry() {
    if (busy.current) return
    // If the very first GET failed, reconnect to the existing workspace. Only
    // save a copy when someone has actually edited the offline example.
    if (!stamp.current && cur.current === initial) return start()
    try {
      if (!stamp.current || status === 'conflict')
        await create({ ...cur.current, name: ('Salinan ' + cur.current.name).slice(0, 64) }, true)
      else await flush()
    } catch (e) {
      report(e)
    }
  }
  return {
    doc,
    pid,
    status,
    error,
    undo,
    redo,
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
    change,
    flush,
    selectProject,
    create,
    retry,
  }
}
