// Shared by React and the isolated watch-together overlay. Only fixed artwork goes into SVG.
const ink = "#57382a";
const heart = '<path d="M0 5C-13-3-4-9 0-5C4-9 13-3 0 5Z" fill="#f47768" stroke="#ab443c" stroke-width="1.4"/>';
const sparkle = '<path d="M0-7Q1-1 6 0Q1 1 0 7Q-1 1-6 0Q-1-1 0-7Z" fill="#ffda6b" stroke="#b97a28" stroke-width="1.3"/>';
const drop = '<path d="M0-6Q-8 5 0 6Q8 5 0-6Z" fill="#81d5f4" stroke="#528bc0" stroke-width="1.5"/>';
function at(x: number,y: number,art: string,scale=1) {
  return '<g transform="translate('+x+' '+y+') scale('+scale+')">'+art+'</g>';
}
function svg(body: string) {
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="none" stroke="'+ink+'" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5">'+body+'</svg>';
}
const eyes = {
  dot: '<ellipse cy="0" rx="2.2" ry="3.2" fill="'+ink+'" stroke="none"/>',
  happy: '<path d="M-4 1q4-7 8 0"/>',
  calm: '<path d="M-4 0q4 4 8 0"/>',
  tight: '<path d="M-4-3 2 0-4 3"/>',
  big: '<circle r="4.7" fill="'+ink+'" stroke="none"/><circle cx="-1.4" cy="-1.6" r="1.7" fill="white" stroke="none"/>',
  love: heart,
  star: sparkle,
  angry: '<path d="m-4-4 7 4"/><circle cy="1" r="1.2" fill="'+ink+'"/>',
  wink: '<path d="M-4 0h7"/>',
};
const mouths = {
  smile:'<path d="M19 30q5 6 10 0"/>',
  cat:'<path d="M18 30q3 5 6 0 3 5 6 0"/>',
  open:'<path d="M17 29h14q-1 9-7 9t-7-9" fill="#ec8775"/>',
  pout:'<path d="M20 33q4-5 8 0"/>',
  kiss:'<path d="M22 28q7 1 2 3 5 2-2 4"/>',
  oh:'<ellipse cx="24" cy="32" rx="3" ry="3.8" fill="#f7a18b"/>',
  flat:'<path d="M21 32h6"/>',
};
function cat(eye: keyof typeof eyes, mouth: keyof typeof mouths, extra="", color="#ffd486", right=eye) {
  return svg('<path d="M5 23Q2 13 5 6Q7 3 17 11Q24 9 31 11Q41 3 43 6Q46 14 43 23C50 45-1 45 5 23Z" fill="#d89559" transform="translate(0 2)"/>'+
    '<path d="M5 22Q2 13 5 6Q7 3 17 11Q24 9 31 11Q41 3 43 6Q46 14 43 22C52 49-4 49 5 22Z" fill="'+color+'"/>'+
    '<path d="M7 16V9l6 4m22 0 6-4v7" stroke="none" fill="#f49480"/><path d="M21 12l1 3m5-3-1 3" stroke="#c8894d"/>'+
    '<g fill="#f49480" stroke="none"><ellipse cx="10" cy="29" rx="4.5" ry="2.6"/><ellipse cx="38" cy="29" rx="4.5" ry="2.6"/></g>'+
    at(15,23,eyes[eye])+'<g transform="translate(33 23) scale(-1 1)">'+eyes[right]+'</g>'+mouths[mouth]+extra);
}
const tears = at(11,31,drop)+at(37,31,drop);
const cream = "#fff1d9";
export const expressions: Record<string,[string,string]> = {
  "😊":["开心",cat("happy","cat")],
  "😌":["放松",cat("calm","smile","",cream)],
  "😆":["兴奋",cat("tight","open",at(40,7,sparkle))],
  "😣":["心烦",cat("tight","pout","","#f8bd98")],
  "🥺":["委屈",cat("big","pout",at(38,30,drop,.75),cream)],
  "😂":["笑哭",cat("happy","open",tears)],
  "🥰":["喜欢",cat("calm","cat",at(39,8,heart)+at(6,34,heart,.75),cream)],
  "😍":["心动",cat("love","open")],
  "😘":["亲亲",cat("dot","kiss",at(37,32,heart),cream,"wink")],
  "😅":["冒汗",cat("happy","smile",at(39,14,drop))],
  "😴":["晚安",cat("calm","oh",'<path d="M30 5h7l-7 7h7" stroke="#7363af"/>',"#ded5fb")],
  "🤔":["思考",cat("dot","flat",'<path fill="#fff2d9" d="M30 43q-6-9 2-11t4 11"/><path d="m11 16 6-2"/>',cream,"wink")],
  "😭":["大哭",cat("calm","oh",tears,cream)],
  "😡":["生气",cat("angry","pout","","#fc9981")],
  "😉":["眨眼",cat("dot","smile",at(41,7,sparkle),cream,"happy")],
  "🤩":["期待",cat("star","open","","#ffbe94")],
  "😳":["害羞",cat("big","oh","","#ffbbac")],
  "😐":["发呆",cat("wink","flat","",cream)],
  "👍":["赞",svg('<path d="M13 39V21Q23 12 23 5Q31 0 29 18H39Q46 18 40 34Q39 42 31 42Z" fill="#ffda88"/><rect x="4" y="20" width="10" height="22" rx="4" fill="#e68a69"/>')],
  "❤️":["爱心",svg(at(24,26,heart,2.8)+'<path d="M11 19q1-4 5-4" stroke="white"/>')],
  "🌙":["月亮",svg('<path d="M25 4A20 20 0 1 0 44 30Q19 33 25 4Z" fill="#ffdb83"/>'+at(36,13,sparkle,1.2))],
  "🌸":["小花",svg('<path d="M16 14C16-1 32-1 32 14C47 8 51 25 36 28C49 40 30 49 24 36C18 49-1 40 12 28C-3 25 1 8 16 14Z" fill="#ffadba"/><circle cx="24" cy="24" r="6" fill="#ffdc75"/>')],
  "☀️":["太阳",svg('<path stroke="#cb772f" d="M24 2v4m0 36v4M2 24h4m36 0h4M8 8l3 3m26 26 3 3M8 40l3-3m26-26 3-3"/><circle cx="24" cy="24" r="14" fill="#ffce69"/><path d="M18 22v1m12-1v1m-9 5q3 3 6 0"/>')],
  "🎉":["庆祝",svg('<path d="M5 43 14 14 34 34Z" fill="#ffcf70"/><path d="m11 24 12 12m-15-4 6 7M22 14Q17 8 24 4m9 22q6-4 10 1" stroke="#e57666" stroke-width="4"/>'+at(36,11,sparkle,1.3))],
};
export const emojiArt = Object.fromEntries(Object.entries(expressions).map(([char,[,art]]) => [char,art]));
