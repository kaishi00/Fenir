const drawings = {
  side: "M4 5h16v14H4zM9.5 5v14",
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  plus: "M12 5v14M5 12h14",
  gear: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM9 14.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z",
  chats: "M5 5h9a5 5 0 0 1 5 5v9h-9a5 5 0 0 1-5-5z",
  down: "M7 10l5 5 5-5",
  back: "M14 6l-6 6 6 6",
  close: "M7 7l10 10M17 7L7 17",
  send: "M12 19V5M6 11l6-6 6 6",
  stop: "M8 8h8v8H8z",
  drop: "M12 4c3.5 4 5.5 6.8 5.5 9.7a5.5 5.5 0 0 1-11 0C6.5 10.8 8.500 8 12 4z",
}
export type IconName = keyof typeof drawings

export function Icon({ name, size = 19 }: { name: IconName; size?: number }) {
  return <svg className="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d={drawings[name]} /></svg>
}
