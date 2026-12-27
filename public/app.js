// 画面: 設定を読み、縦書きのページを組み、玉モードをプレビューし、書き出しを頼む。
(() => {
  const $ = (id) => document.getElementById(id);
  const SAMPLE = "羅生門\n芥川龍之介\n\n-------------------------------------------------------\n【テキスト中に現れる記号について】\n《》：ルビ\n｜：ルビの付く文字列の始まりを特定する記号\n［＃］：入力者注　主に外字の説明や、傍点の位置の指定\n-------------------------------------------------------\n\n　ある日の暮方の事である。一人の下人が、羅生門の下で雨やみを待っていた。\n\n　広い門の下には、この男のほかに誰もいない。ただ、所々丹塗の剥げた、大きな円柱に、蟋蟀が一匹とまっている。羅生門が、朱雀大路にある以上は、この男のほかにも、雨やみをする市女笠や揉烏帽子が、もう二三人はありそうなものである。それが、この男のほかには誰もいない。\n\n　何故かと云うと、この二三年、京都には、地震とか辻風とか火事とか饑饉とか云う災がつづいて起った。そこで洛中のさびれ方は一通りではない。旧記によると、仏像や仏具を打砕いて、その丹がついたり、金銀の箔がついたりした木を、路ばたにつみ重ねて、薪の料に売っていたと云う事である。洛中がその始末であるから、羅生門の修理などは、元より誰も捨てて顧る者がなかった。するとその荒れ果てたのをよい事にして、狐狸が棲む。盗人が棲む。とうとうしまいには、引取り手のない死人を、この門へ持って来て、棄てて行くと云う習慣さえ出来た。そこで、日の目が見えなくなると、誰でも気味を悪るがって、この門の近所へは足ぶみをしない事になってしまったのである。\n\n　その代りまた鴉がどこからか、たくさん集って来た。昼間見ると、その鴉が何羽となく輪を描いて、高い鴟尾のまわりを啼きながら、飛びまわっている。ことに門の上の空が、夕焼けであかくなる時には、それが胡麻をまいたようにはっきり見えた。鴉は、もちろん、門の上にある死人の肉を、啄みに来るのである。――もっとも今日は、刻限が遅いせいか、一羽も見えない。ただ、所々、崩れかかった、そうしてその崩れ目に長い草のはえた石段の上に、鴉の糞が、点々と白くこびりついているのが見える。下人は七段ある石段の一番上の段に、洗いざらした紺の襖の尻を据えて、右の頬に出来た、大きな面皰を気にしながら、ぼんやり、雨のふるのを眺めていた。\n\n　作者はさっき、「下人が雨やみを待っていた」と書いた。しかし、下人は雨がやんでも、格別どうしようと云う当てはない。ふだんなら、もちろん、主人の家へ帰る可き筈である。所がその主人からは、四五日前に暇を出された。前にも書いたように、当時京都の町は一通りならず衰微していた。今この下人が、永年、使われていた主人から、暇を出されたのも、実はこの衰微の小さな余波にほかならない。だから「下人が雨やみを待っていた」と云うよりも「雨にふりこめられた下人が、行き所がなくて、途方にくれていた」と云う方が、適当である。その上、今日の空模様も少なからず、この平安朝の下人の Sentimentalisme に影響した。申の刻下りからふり出した雨は、いまだに上がるけしきがない。そこで、下人は、何を措いても差当り明日の暮しをどうにかしようとして――云わばどうにもならない事を、どうにかしようとして、とりとめもない考えをたどりながら、さっきから朱雀大路にふる雨の音を、聞くともなく聞いていたのである。\n";

  let text = SAMPLE, cfg = { ...Orb.DEFAULTS }, flows = [], inkFlows = [], pages = [], pageIndex = 0;
  let info = null, passes = [], playing = false, time = 0, lastTick = 0, jobId = null;
  const stage = $("stage"), inkStage = $("inkstage"), mask = $("mask"), top = $("top");

  const num = (id) => Number($(id).value);
  function readCfg() {
    const [w, h] = $("size").value.split("x").map(Number);
    cfg = { ...Orb.DEFAULTS, width: w, height: h, font: $("font").value, fontSize: num("fontSize") || 32, lineHeight: num("lineHeight") || 1.9,
      margin: num("margin") || 0, bg: $("bg").value, fg: $("fg").value, tcy: $("tcy").checked, keepTitle: $("keepTitle").checked,
      orbAll: $("orbAll").checked, pastel: $("pastel").checked, dot: $("dot").checked, order: $("order").value, hideSide: $("hideSide").value,
      ratio: Math.max(50, Math.min(90, num("ratio") || 50)), speed: num("speed") || 150, orbScale: num("orbScale") || 1.7,
      pause: num("pause") || 0, turnPause: num("turnPause") || 0, fps: Number($("fps").value), maskColor: $("maskColor").value };
  }

  async function rebuild() {
    readCfg();
    flows = Layout.build(stage, Aozora.parse(text, cfg).chunks, cfg);
    inkFlows = Layout.build(inkStage, Aozora.parse(text, cfg).chunks, cfg);
    document.documentElement.style.setProperty("--ink", cfg.orbColor);
    await document.fonts.ready;
    pages = Layout.indexPages(Layout.paginate(stage, flows, cfg));
    Layout.paginate(inkStage, inkFlows, cfg);
    for (const c of [mask, top]) { c.width = cfg.width; c.height = cfg.height; }
    $("holder").style.width = cfg.width + "px"; $("holder").style.height = cfg.height + "px";
    fit();
    $("pages").textContent = "/ " + pages.length;
    $("page").max = pages.length;
    pageIndex = Math.min(pageIndex, Math.max(0, pages.length - 1));
    time = 0;
    showPage();
  }
  function fit() {
    const avail = $("frame").clientWidth - 2, s = Math.min(1, avail / cfg.width);
    $("holder").style.transform = "scale(" + s + ")";
    $("frame").style.height = cfg.height * s + 2 + "px";
  }
  addEventListener("resize", fit);

  function showPage() {
    if (!pages.length) { info = null; return; }
    info = Layout.show(stage, flows, pages[pageIndex], cfg);
    Layout.show(inkStage, inkFlows, pages[pageIndex], cfg);
    info.bands = null;
    passes = Orb.buildPasses(info, cfg);
    $("page").value = pageIndex + 1;
    draw();
  }
  const pageLen = () => (passes.length ? passes[passes.length - 1].t0 + passes[passes.length - 1].dur + (cfg.pause + cfg.turnPause) / 1000 : 1);

  // プレビュー: 書き出しと同じ compose で 1 コマを作り、canvas に出す。
  // ただし本文の絵は、画面の DOM をそのまま見せ、canvas にはマスクと玉だけを重ねる（下の層は透明）。
  const baseBuf = {}, outBuf = {};
  function draw() {
    const mc = mask.getContext("2d"), tc = top.getContext("2d");
    mc.clearRect(0, 0, cfg.width, cfg.height); tc.clearRect(0, 0, cfg.width, cfg.height);
    $("inkclip").style.clipPath = "none"; $("inkclip").style.display = "none";
    if (!info || !$("showMask").checked) return;
    const key = cfg.width + "x" + cfg.height;
    if (!baseBuf[key]) { baseBuf[key] = new Uint8ClampedArray(cfg.width * cfg.height * 4); outBuf[key] = new Uint8ClampedArray(cfg.width * cfg.height * 4); }
    const page = { ...info, base: baseBuf[key], ink: null, w: cfg.width, h: cfg.height };
    // 透明な下地で合成し、下地のままの画素を透明にする。
    Orb.compose(page, passes, time, cfg, outBuf[key]);
    const img = mc.createImageData(cfg.width, cfg.height);
    img.data.set(outBuf[key]);
    mc.putImageData(img, 0, 0);
  }

  function tick(now) {
    if (!playing) return;
    time += (now - lastTick) / 1000; lastTick = now;
    if (time >= pageLen()) {
      if (pageIndex + 1 < pages.length) { pageIndex++; time = 0; showPage(); }
      else { time = pageLen(); playing = false; $("play").textContent = "再生"; }
    }
    draw();
    if (playing) requestAnimationFrame(tick);
  }

  $("play").onclick = () => {
    playing = !playing; $("play").textContent = playing ? "一時停止" : "再生";
    if (playing) { if (time >= pageLen() && pageIndex + 1 >= pages.length) { pageIndex = 0; time = 0; showPage(); } lastTick = performance.now(); requestAnimationFrame(tick); }
  };
  $("restart").onclick = () => { pageIndex = 0; time = 0; showPage(); };
  $("prev").onclick = () => { pageIndex = Math.max(0, pageIndex - 1); time = 0; showPage(); };
  $("next").onclick = () => { pageIndex = Math.min(pages.length - 1, pageIndex + 1); time = 0; showPage(); };
  $("page").onchange = () => { pageIndex = Math.max(0, Math.min(pages.length - 1, (num("page") || 1) - 1)); time = 0; showPage(); };
  $("showMask").onchange = draw;

  $("sample").onclick = () => { text = SAMPLE; $("text").value = ""; rebuild(); };
  $("loadText").onclick = () => { if ($("text").value.trim()) { text = $("text").value; rebuild(); } };
  $("file").onchange = async () => {
    const f = $("file").files[0]; if (!f) return;
    const r = await fetch("/api/decode", { method: "POST", headers: { "x-name": encodeURIComponent(f.name) }, body: f });
    const j = await r.json();
    if (j.error) { $("info").textContent = j.error; return; }
    text = j.text; pageIndex = 0;
    $("info").textContent = f.name + "（" + j.encoding + "）";
    rebuild();
  };
  for (const el of document.querySelectorAll(".panel input, .panel select")) if (!["file", "text", "from", "to"].includes(el.id)) el.addEventListener("change", () => { time = 0; rebuild(); });

  $("export").onclick = async () => {
    readCfg();
    const r = await fetch("/api/export", { method: "POST", body: JSON.stringify({ text, cfg, from: num("from") || 1, to: num("to") || 0 }) });
    const j = await r.json();
    if (j.error) { $("job").textContent = j.error; return; }
    jobId = j.id; $("export").disabled = true; $("cancel").disabled = false;
    poll();
  };
  $("cancel").onclick = () => { if (jobId) fetch("/api/job/" + jobId + "?cancel=1"); };
  async function poll() {
    const j = await (await fetch("/api/job/" + jobId)).json();
    $("prog").value = j.total ? j.done / j.total : 0;
    $("job").textContent = j.state + (j.total ? " " + j.done + " / " + j.total + " コマ" : "") + (j.error ? ": " + j.error : "");
    if (j.state === "完了") {
      $("job").textContent = "完了（" + j.seconds.toFixed(1) + " 秒）\n保存先: " + j.file + "\n";
      const a = document.createElement("a"); a.href = "/output/" + j.name; a.textContent = "MP4 をダウンロード"; a.download = j.name;
      $("job").appendChild(a);
    }
    if (["完了", "エラー", "中止"].includes(j.state)) { $("export").disabled = false; $("cancel").disabled = true; return; }
    setTimeout(poll, 500);
  }

  fetch("/api/status").then((r) => r.json()).then((s) => {
    if (!s.ffmpeg || !s.browser) $("job").textContent = (!s.ffmpeg ? "ffmpeg が見つかりません。" : "") + (!s.browser ? "Chrome / Edge が見つかりません。" : "");
  });
  rebuild();
})();
