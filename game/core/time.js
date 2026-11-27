// คำนวณช่วงเวลา เช้า / กลางวัน / เย็น / กลางคืน
export function getDayPhaseInfo(minutes) {
  const hour = (Math.floor(minutes / 60)) % 24;
  if (hour >= 5 && hour < 10) {
    return { id: 'morning', label: '🌅 เช้า', isNight: false, tint: 'rgba(253, 186, 116, 0.14)', skyTop: '#3b4a6b', skyBot: '#1e293b' };
  } else if (hour >= 10 && hour < 16) {
    return { id: 'day', label: '☀️ กลางวัน', isNight: false, tint: null, skyTop: '#2d3748', skyBot: '#1a202c' };
  } else if (hour >= 16 && hour < 19) {
    return { id: 'evening', label: '🌇 เย็น', isNight: false, tint: 'rgba(249, 115, 22, 0.24)', skyTop: '#4c2c44', skyBot: '#1e1b2e' };
  } else {
    return { id: 'night', label: '🌙 กลางคืน', isNight: true, tint: 'rgba(10, 18, 42, 0.52)', skyTop: '#090d1a', skyBot: '#03050a' };
  }
}

