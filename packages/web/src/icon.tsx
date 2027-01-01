const drawings = {
  side: "M4 5h16v14H4zM9.5 5v14",
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  plus: "M12 5v14M5 12h14",
  gear: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM9 14.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z",
  inbox: "M4 13l3-8h10l3 8v6H4zM4 13h5c.3 2 1.400 3 3 3s2.700-1 3-3h5",
  chats: "M5 5h9a5 5 0 0 1 5 5v9h-9a5 5 0 0 1-5-5z",
  down: "M7 10l5 5 5-5",
  back: "M14 6l-6 6 6 6",
  close: "M7 7l10 10M17 7L7 17",
  send: "M12 19V5M6 11l6-6 6 6",
  stop: "M8 8h8v8H8z",
  spark: "M12 4c.8 4.600 3.400 7.200 8 8-4.600.8-7.200 3.400-8 8-.8-4.600-3.400-7.200-8-8 4.600-.8 7.200-3.400 8-8z",
  people: "M9 5a3.200 3.200 0 1 0 0 6.400A3.200 3.200 0 0 0 9 5zM3.500 19c.4-3.300 2.600-5 5.500-5s5.100 1.700 5.500 5M16 5.500a3 3 0 0 1 0 5.600M17.500 14.300c1.800.7 2.800 2.300 3 4.700",
  bolt: "M13.500 2L5 13.500h5.500L9.500 22 19 9.500h-6z",
  pin: "M9 4h6l-1 6 3.500 3v2h-11v-2L10 10zM12 15v5.500",
  look: "M10.500 4.500a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM15 15l4.500 4.500",
  more: "M6 12h.01M12 12h.01M18 12h.01",
  keep: "M7 4h10v16l-5-4-5 4z",
  copy: "M9 9h11v11H9zM15 9V4H4v11h5",
  file: "M6 3.500h8l4 4v13H6zM13.500 3.500v4.500H18",
  globe: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM4 12h16M12 4c2.300 2.200 3.400 4.900 3.400 8s-1.100 5.800-3.400 8c-2.300-2.200-3.400-4.900-3.400-8s1.100-5.800 3.400-8z",
  skill: "M6 4h12v16H6zM9.500 9l1.500 1.500L14.500 7M9.500 15h5",
  drop: "M12 4c3.5 4 5.5 6.8 5.5 9.7a5.5 5.5 0 0 1-11 0C6.5 10.8 8.500 8 12 4z",
}
export type IconName = keyof typeof drawings

export function Icon({ name, size = 19 }: { name: IconName; size?: number }) {
  return <svg className="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d={drawings[name]} /></svg>
}
