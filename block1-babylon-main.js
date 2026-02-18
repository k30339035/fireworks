// Babylon.js 도미노 텍스트 (애니메이션 기반 체인 반응 버전)
// - TextToDomino 로 계산한 경로를 따라 도미노를 세우고
// - 물리엔진 대신 키프레임 애니메이션으로 앞에서부터 순차적으로 쓰러뜨립니다.

(function () {
  const canvasContainer = document.getElementById("canvas-container");
  const textInput = document.getElementById("textInput");
  const createBtn = document.getElementById("createBtn");
  const toppleBtn = document.getElementById("toppleBtn");
  const resetBtn = document.getElementById("resetBtn");
  const dominoCountEl = document.getElementById("dominoCount");
  const statusEl = document.getElementById("status");
  const loadingEl = document.getElementById("loading");
  const debugInfoEl = document.getElementById("debugInfo");

  // Babylon 캔버스
  const canvas = document.createElement("canvas");
  canvas.id = "renderCanvas";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvasContainer.appendChild(canvas);

  const engine = new BABYLON.Engine(canvas, true, {
    preserveDrawingBuffer: true,
    stencil: true,
  });

  const scene = new BABYLON.Scene(engine);
  scene.clearColor = new BABYLON.Color4(0.88, 0.91, 1.0, 1.0);

  // 카메라
  const camera = new BABYLON.ArcRotateCamera(
    "camera",
    -Math.PI / 2.2,
    Math.PI / 3,
    120,
    new BABYLON.Vector3(0, 20, 0),
    scene
  );
  camera.lowerRadiusLimit = 40;
  camera.upperRadiusLimit = 260;
  camera.wheelDeltaPercentage = 0.01;
  camera.attachControl(canvas, true);

  // 조명
  const hemi = new BABYLON.HemisphericLight(
    "hemi",
    new BABYLON.Vector3(0, 1, 0),
    scene
  );
  hemi.intensity = 0.7;

  const dir = new BABYLON.DirectionalLight(
    "dir",
    new BABYLON.Vector3(-0.5, -1, -0.3),
    scene
  );
  dir.position = new BABYLON.Vector3(60, 80, 40);
  dir.intensity = 0.9;

  const shadowGen = new BABYLON.ShadowGenerator(2048, dir);
  shadowGen.useExponentialShadowMap = true;

  // 바닥
  const ground = BABYLON.MeshBuilder.CreateGround(
    "ground",
    { width: 300, height: 300 },
    scene
  );
  const groundMat = new BABYLON.StandardMaterial("groundMat", scene);
  groundMat.diffuseColor = new BABYLON.Color3(0.94, 0.96, 1.0);
  groundMat.specularColor = new BABYLON.Color3(0, 0, 0);
  ground.material = groundMat;
  ground.receiveShadows = true;

  const soundSystem = new SoundSystem();
  const textConverter = new TextToDomino();

  // 도미노 크기
  const dominoSize = { width: 0.9, height: 4.0, depth: 1.0 };

  /** @type {BABYLON.Mesh[]} */
  let dominoMeshes = [];

  function setStatus(msg) {
    if (statusEl) statusEl.textContent = msg;
  }
  function setDominoCount(n) {
    if (dominoCountEl) dominoCountEl.textContent = String(n);
  }
  function setLoading(show) {
    if (!loadingEl) return;
    if (show) loadingEl.classList.remove("hidden");
    else loadingEl.classList.add("hidden");
  }
  function setDebugInfo(text) {
    if (debugInfoEl) debugInfoEl.textContent = text;
  }

  // 캔버스에 텍스트를 그리고 픽셀을 스캔해서
  // 글자 모양 그대로의 도미노 위치를 계산한다.
  function getDominoPositions(text) {
    const tempCanvas = document.createElement("canvas");
    const ctx = tempCanvas.getContext("2d");

    const font = "bold 110px 'Noto Sans KR', Arial, sans-serif";
    ctx.font = font;

    const metrics = ctx.measureText(text);
    const width = Math.ceil(metrics.width);
    const height = 140;

    tempCanvas.width = width;
    tempCanvas.height = height;

    ctx.font = font;
    ctx.fillStyle = "black";
    ctx.textBaseline = "top";
    ctx.clearRect(0, 0, width, height);
    ctx.fillText(text, 0, 0);

    const img = ctx.getImageData(0, 0, width, height);
    const positions = [];

    const resolution = 3; // 작을수록 더 촘촘하게 샘플링
    const SCALE = 0.4;    // 2D→3D 스케일 (글자 전체 크기 조절)

    for (let y = 0; y < height; y += resolution) {
      for (let x = 0; x < width; x += resolution) {
        const idx = (y * width + x) * 4;
        const alpha = img.data[idx + 3];
        if (alpha > 40) {
          const worldX = (x - width / 2) * SCALE;
          const worldZ = (y - height / 2) * SCALE;
          positions.push(
            new BABYLON.Vector3(worldX, dominoSize.height / 2, -worldZ)
          );
        }
      }
    }

    return { positions, width, height };
  }

  function clearDominos() {
    dominoMeshes.forEach((m) => m.dispose());
    dominoMeshes = [];
    setDominoCount(0);
  }

  function adjustCameraToStats(stats) {
    if (!stats || stats.count === 0) return;
    const span = Math.max(stats.width, stats.depth, 40);
    const distance = span * 1.1 + 40;
    const y = distance * 0.6;
    camera.setPosition(
      new BABYLON.Vector3(stats.center.x, y, stats.center.z + distance)
    );
    camera.setTarget(new BABYLON.Vector3(stats.center.x, 0, stats.center.z));
  }

  // 개별 도미노 하나를 쓰러뜨리는 애니메이션 생성
  // - 피벗을 블럭의 "아랫부분 + 앞쪽 모서리"로 잡아서
  //   실제 도미노처럼 모서리를 축으로 회전하는 느낌을 준다.
  // - 약간의 랜덤 흔들림을 추가해서 자로 잰 듯한 느낌을 줄인다.
  function createFallAnimation(mesh, delayMs, forwardSign = 1) {
    const frameRate = 60;
    const totalFrames = frameRate * 0.7; // 약 0.7초 동안 넘어짐

    // X축 회전 (앞으로 쓰러짐)
    const animX = new BABYLON.Animation(
      "dominoFallX",
      "rotation.x",
      frameRate,
      BABYLON.Animation.ANIMATIONTYPE_FLOAT,
      BABYLON.Animation.ANIMATIONLOOPMODE_CONSTANT
    );

    const startX = 0;
    const endX =
      -forwardSign * (Math.PI * (0.45 + Math.random() * 0.12)); // 80~105도 사이

    const keysX = [
      { frame: 0, value: startX },
      { frame: totalFrames * 0.2, value: startX + forwardSign * 0.1 }, // 살짝 뒤로 갔다가
      { frame: totalFrames, value: endX },
    ];
    animX.setKeys(keysX);

    // Z축 살짝 흔들림 (자연스러운 비틀림)
    const animZ = new BABYLON.Animation(
      "dominoFallZ",
      "rotation.z",
      frameRate,
      BABYLON.Animation.ANIMATIONTYPE_FLOAT,
      BABYLON.Animation.ANIMATIONLOOPMODE_CONSTANT
    );

    const wobble = 0.05 + Math.random() * 0.05; // 3~6도 정도
    const keysZ = [
      { frame: 0, value: 0 },
      { frame: totalFrames * 0.3, value: wobble },
      { frame: totalFrames, value: wobble * 0.3 },
    ];
    animZ.setKeys(keysZ);

    mesh.animations = [animX, animZ];

    // 피벗을 도미노의 "아래 앞 모서리"로 설정
    mesh.setPivotPoint(
      new BABYLON.Vector3(0, -dominoSize.height / 2, dominoSize.depth / 2)
    );

    setTimeout(() => {
      scene.beginAnimation(mesh, 0, totalFrames, false, 1.0, () => {});
      soundSystem.playDominoFall(1.0, 0.6);
    }, delayMs);
  }

  async function createDominosFromText(text) {
    text = (text || "").trim();
    if (!text) {
      alert("텍스트를 입력해주세요!");
      return;
    }

    setLoading(true);
    setStatus("도미노 생성 중...");
    soundSystem.playClick();

    await new Promise((r) => setTimeout(r, 40));

    try {
      clearDominos();

      // 1) 캔버스 스캐닝으로 글자 모양 그대로의 좌표 배열을 만든다.
      const { positions, width, height } = getDominoPositions(text);
      if (!positions.length) {
        alert("텍스트를 캔버스에서 읽지 못했습니다. 다른 텍스트를 시도해보세요.");
        setStatus("실패");
        return;
      }

      // 통계 계산 (카메라 위치 결정용)
      const xs = positions.map((p) => p.x);
      const zs = positions.map((p) => p.z);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minZ = Math.min(...zs);
      const maxZ = Math.max(...zs);
      const stats = {
        count: positions.length,
        width: maxX - minX,
        depth: maxZ - minZ,
        center: {
          x: (minX + maxX) / 2,
          z: (minZ + maxZ) / 2,
        },
      };

      const meshes = [];

      positions.forEach((p, index) => {
        const box = BABYLON.MeshBuilder.CreateBox(
          "domino_" + index,
          {
            width: dominoSize.width,
            height: dominoSize.height,
            depth: dominoSize.depth,
          },
          scene
        );

        const mat = new BABYLON.StandardMaterial("dominoMat_" + index, scene);
        if (index === 0) {
          mat.diffuseColor = new BABYLON.Color3(0.9, 0.35, 0.4); // 첫 블럭
        } else {
          const hue = 0.6 + 0.1 * Math.sin(index * 0.15);
          mat.diffuseColor = new BABYLON.Color3(
            0.4 + 0.1 * Math.sin(hue),
            0.4 + 0.05 * Math.cos(hue * 1.3),
            0.9
          );
        }
        box.material = mat;

        box.position = p.clone();
        box.rotationQuaternion = null;
        box.rotation.y = 0;
        box.rotation.x = 0;

        shadowGen.addShadowCaster(box);

        meshes.push(box);
      });

      dominoMeshes = meshes;

      setDominoCount(dominoMeshes.length);
      setDebugInfo(
        [
          `도미노 개수: ${dominoMeshes.length}`,
          `텍스트 영역(px): ${width} x ${height}`,
          `폭 x 깊이(월드): ${stats.width.toFixed(1)} x ${stats.depth.toFixed(1)}`,
        ].join("\n")
      );

      adjustCameraToStats(stats);

      toppleBtn.disabled = dominoMeshes.length === 0;
      setStatus("준비 완료 ✓");
      soundSystem.playSuccess();
    } catch (e) {
      console.error(e);
      alert("도미노 생성 중 오류가 발생했습니다: " + e.message);
      setStatus("오류 발생");
    } finally {
      setLoading(false);
    }
  }

  function toppleDominos() {
    if (!dominoMeshes.length) return;
    toppleBtn.disabled = true;
    setStatus("도미노 쓰러지는 중...");
    soundSystem.playClick();

    // 글자 모양을 유지한 채, 앞쪽(카메라 기준)에서부터 파도처럼 쓰러지게 한다.
    const baseDelay = 40; // 기본 시간 단위(ms)

    const zs = dominoMeshes.map((m) => m.position.z);
    const minZ = Math.min(...zs);
    const maxZ = Math.max(...zs);
    const spanZ = Math.max(1e-3, maxZ - minZ);

    dominoMeshes.forEach((mesh) => {
      // 앞쪽(작은 z)일수록 먼저, 뒤쪽일수록 나중에 쓰러지도록 딜레이 계산
      const t = (mesh.position.z - minZ) / spanZ; // 0~1
      const delay = t * dominoMeshes.length * (baseDelay * 0.6);
      const sign = 1; // 모두 같은 방향으로 쓰러지게 연출
      createFallAnimation(mesh, delay, sign);
    });
  }

  // UI 이벤트
  createBtn?.addEventListener("click", () => {
    createDominosFromText(textInput.value);
  });

  textInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      createDominosFromText(textInput.value);
    }
  });

  toppleBtn?.addEventListener("click", () => {
    toppleDominos();
  });

  resetBtn?.addEventListener("click", () => {
    soundSystem.playClick();
    clearDominos();
    textInput.value = "안녕";
    setStatus("대기 중");
    setDebugInfo("초기화됨");
    camera.setPosition(new BABYLON.Vector3(0, 40, 120));
    camera.setTarget(BABYLON.Vector3.Zero());
    toppleBtn.disabled = true;
  });

  // 렌더 루프
  engine.runRenderLoop(() => {
    scene.render();
  });

  window.addEventListener("resize", () => {
    engine.resize();
  });

  // URL 쿼리에서 초기 텍스트를 받아와 자동 생성 (fireworks Block1 연동)
  try {
    const params = new URLSearchParams(window.location.search);
    const initialText = (params.get("text") || "").trim();
    if (initialText && textInput) {
      textInput.value = initialText;
      // 폰트 로딩은 opentype.js + 캔버스 렌더링이라 별도 대기 없이 호출해도 안전
      createDominosFromText(initialText);
    }
  } catch (e) {
    console.warn("초기 텍스트 파싱 중 오류:", e);
  }

  setStatus("엔진 준비 완료. 텍스트를 입력하고 도미노를 생성해 보세요.");
})();

