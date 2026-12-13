export function coverId(value, roomId) {
  return typeof value === 'string' && /^r[1-6]$/.test(value) ? value : `r${Number.parseInt(roomId.slice(0,2),16)%6+1}`;
}

export function defaultAvatar(userId) {
  const index = Number.parseInt(userId.slice(0,4),16)%12+1;
  return `/avatar-preset-p${String(index).padStart(2,'0')}.png`;
}
