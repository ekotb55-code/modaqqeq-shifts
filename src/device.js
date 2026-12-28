// موبايل ولا كمبيوتر؟ بنعرف من نوع الجهاز مش من شاشة اللمس، علشان كمبيوتر الكاشير التاتش يتحسب كمبيوتر.
export function isPhoneDevice(nav = typeof navigator === 'undefined' ? null : navigator) {
  if (!nav) return false;
  const ua = nav.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua) || nav.userAgentData?.mobile) return true;
  const touch = (nav.maxTouchPoints || 0) > 1;
  if (/Macintosh/.test(ua) && touch) return true; // آيباد
  if (/Linux/.test(ua) && touch && /arm|aarch/i.test(nav.platform || '')) return true; // أندرويد على «نسخة الكمبيوتر»
  return false;
}
