/**
 * 텍스트를 도미노 좌표로 변환하는 유틸리티 (개선 버전)
 */
class TextToDomino {
    constructor() {
        this.canvas = document.createElement('canvas');
        this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
        this.dominoSpacing = 1.0; // 도미노 간격
        this.debug = true;

        // OpenType.js 기반 벡터 폰트 사용 준비
        this.font = null;
        this.fontLoadError = null;
        this.fontSizeDefault = 60;

        if (window.opentype) {
            const FONT_URL = './fonts/NotoSansKR-Bold.ttf';
            window.opentype.load(FONT_URL, (err, font) => {
                if (err || !font) {
                    console.warn('[TextToDomino] 폰트 로드 실패, 기존 캔버스 방식으로 폴백합니다.', err);
                    this.fontLoadError = err || new Error('Font load failed');
                    return;
                }
                this.font = font;
                console.log('[TextToDomino] 벡터 폰트 로드 완료:', FONT_URL);
            });
        } else {
            console.warn('[TextToDomino] OpenType.js 를 찾을 수 없습니다. 캔버스 픽셀 방식만 사용합니다.');
        }
    }

    /**
     * 한글 텍스트를 도미노 좌표 배열로 변환
     * @param {string} text - 변환할 텍스트
     * @param {number} fontSize - 폰트 크기
     * @returns {Array} 도미노 좌표 배열 [{x, y, z, rotation}, ...]
     */
    textToCoordinates(text, fontSize = 60) {
        if (!text || text.trim().length === 0) {
            console.warn('Empty text provided');
            return [];
        }

        console.log(`Converting text: "${text}" with fontSize: ${fontSize}`);

        // 1) 벡터 폰트(OpenType.js)가 준비되어 있으면 우선 사용 (글자 윤곽이 가장 또렷함)
        if (this.font) {
            try {
                const coords = this.textToCoordinatesFromPath(text, fontSize);
                if (coords.length > 0) {
                    return coords;
                }
                console.warn('[TextToDomino] 벡터 경로에서 좌표를 생성하지 못해, 캔버스 방식으로 폴백합니다.');
            } catch (e) {
                console.error('[TextToDomino] 벡터 경로 처리 중 오류, 캔버스 방식으로 폴백합니다.', e);
            }
        }

        // 2) OpenType.js 를 사용할 수 없거나 실패한 경우, 기존 캔버스 픽셀 방식 사용
        return this.textToCoordinatesFromCanvas(text, fontSize);
    }

    /**
     * OpenType.js 폰트 벡터 경로를 사용한 좌표 생성
     * 글자 외곽선을 따라 도미노를 배치하여 훨씬 또렷한 형태를 만듭니다.
     */
    textToCoordinatesFromPath(text, fontSize = this.fontSizeDefault) {
        if (!this.font) {
            return [];
        }

        const fontScale = fontSize;
        const path = this.font.getPath(text, 0, 0, fontScale);
        const points = this.samplePath(path, fontScale * 0.22); // 글자 크기에 비례한 샘플 간격

        if (points.length === 0) {
            return [];
        }

        // 중심 정렬
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const p of points) {
            if (p.x < minX) minX = p.x;
            if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
        }
        const centerX = (minX + maxX) / 2;
        const centerY = (minY + maxY) / 2;

        // 폰트 좌표 -> 3D 월드 좌표로 변환
        const scale = 0.12; // 전체 글자 크기 스케일
        const coords = [];

        for (let i = 0; i < points.length; i++) {
            const p = points[i];
            const px = (p.x - centerX) * scale;
            const pz = -(p.y - centerY) * scale; // 캔버스와 Z축 방향 차이 보정

            // 인접 포인트를 이용해서 진행 방향으로 회전 계산
            let rotation = 0;
            if (i < points.length - 1) {
                const np = points[i + 1];
                const nx = (np.x - centerX) * scale;
                const nz = -(np.y - centerY) * scale;
                const dx = nx - px;
                const dz = nz - pz;
                rotation = Math.atan2(dx, dz);
            } else if (coords.length > 0) {
                // 마지막 점은 직전 도미노와 같은 방향
                rotation = coords[coords.length - 1].rotation;
            }

            coords.push({
                x: px,
                y: 0,
                z: pz,
                rotation
            });
        }

        // 간격이 벌어진 구간은 기존 fillGaps 로 메꿔서 더 촘촘하게
        const filled = this.fillGaps(coords, 3.0);
        console.log(`[TextToDomino] 벡터 경로 기반 좌표: 원본 ${coords.length}, 간격 채운 후 ${filled.length}`);

        return filled;
    }

    /**
     * OpenType Path 를 일정 간격으로 샘플링하여 포인트 리스트 생성
     * (선/곡선 구간을 모두 따라가며 점을 찍습니다)
     */
    samplePath(path, step = 12) {
        const points = [];
        const cmds = path.commands || [];
        let current = { x: 0, y: 0 };

        const pushUnique = (x, y) => {
            const last = points[points.length - 1];
            if (!last || last.x !== x || last.y !== y) {
                points.push({ x, y });
            }
        };

        for (const cmd of cmds) {
            if (cmd.type === 'M') {
                current = { x: cmd.x, y: cmd.y };
                pushUnique(current.x, current.y);
            } else if (cmd.type === 'L') {
                const from = { ...current };
                const to = { x: cmd.x, y: cmd.y };
                const dx = to.x - from.x;
                const dy = to.y - from.y;
                const dist = Math.hypot(dx, dy);
                const steps = Math.max(1, Math.floor(dist / step));
                for (let i = 1; i <= steps; i++) {
                    const t = i / steps;
                    const x = from.x + dx * t;
                    const y = from.y + dy * t;
                    pushUnique(x, y);
                }
                current = to;
            } else if (cmd.type === 'Q') {
                // 2차 베지어
                const from = { ...current };
                const c1 = { x: cmd.x1, y: cmd.y1 };
                const to = { x: cmd.x, y: cmd.y };
                const segments = Math.max(
                    6,
                    Math.floor(
                        (Math.hypot(c1.x - from.x, c1.y - from.y) +
                            Math.hypot(to.x - c1.x, to.y - c1.y)) /
                        step
                    )
                );
                for (let i = 1; i <= segments; i++) {
                    const t = i / segments;
                    const mt = 1 - t;
                    const x = mt * mt * from.x + 2 * mt * t * c1.x + t * t * to.x;
                    const y = mt * mt * from.y + 2 * mt * t * c1.y + t * t * to.y;
                    pushUnique(x, y);
                }
                current = to;
            } else if (cmd.type === 'C') {
                // 3차 베지어
                const from = { ...current };
                const c1 = { x: cmd.x1, y: cmd.y1 };
                const c2 = { x: cmd.x2, y: cmd.y2 };
                const to = { x: cmd.x, y: cmd.y };
                const approxLen =
                    Math.hypot(c1.x - from.x, c1.y - from.y) +
                    Math.hypot(c2.x - c1.x, c2.y - c1.y) +
                    Math.hypot(to.x - c2.x, to.y - c2.y);
                const segments = Math.max(8, Math.floor(approxLen / step));
                for (let i = 1; i <= segments; i++) {
                    const t = i / segments;
                    const mt = 1 - t;
                    const mt2 = mt * mt;
                    const t2 = t * t;
                    const x =
                        mt2 * mt * from.x +
                        3 * mt2 * t * c1.x +
                        3 * mt * t2 * c2.x +
                        t2 * t * to.x;
                    const y =
                        mt2 * mt * from.y +
                        3 * mt2 * t * c1.y +
                        3 * mt * t2 * c2.y +
                        t2 * t * to.y;
                    pushUnique(x, y);
                }
                current = to;
            }
        }

        return points;
    }

    /**
     * 기존 캔버스(비트맵) 방식: 폰트를 캔버스에 그린 뒤 픽셀을 샘플링
     */
    textToCoordinatesFromCanvas(text, fontSize = 60) {
        // 폰트 설정
        const fontWeight = 'bold';
        const fontFamily = "'Noto Sans KR', Arial, sans-serif";
        this.ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
        this.ctx.textBaseline = 'middle';
        this.ctx.textAlign = 'left';

        // 텍스트 크기 측정
        const metrics = this.ctx.measureText(text);
        const textWidth = Math.ceil(metrics.width);
        const textHeight = fontSize * 1.5;

        // 캔버스 크기 설정
        const padding = Math.ceil(fontSize * 0.5);
        this.canvas.width = textWidth + padding * 2;
        this.canvas.height = textHeight + padding * 2;

        console.log(`Canvas size: ${this.canvas.width}x${this.canvas.height}`);

        // 배경을 흰색으로
        this.ctx.fillStyle = 'white';
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

        // 텍스트 스타일 재설정 (캔버스 크기 변경 시 리셋됨)
        this.ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
        this.ctx.textBaseline = 'middle';
        this.ctx.textAlign = 'left';
        this.ctx.fillStyle = 'black';

        // 텍스트 렌더링
        const x = padding;
        const y = this.canvas.height / 2;
        this.ctx.fillText(text, x, y);

        // 디버그: 캔버스를 데이터 URL로 출력
        if (this.debug) {
            const dataUrl = this.canvas.toDataURL();
            console.log('Canvas rendered. Preview:', dataUrl.substring(0, 100) + '...');
        }

        // 픽셀 데이터 가져오기
        const imageData = this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height);
        const pixels = imageData.data;

        // 픽셀을 도미노 좌표로 변환
        const coordinates = [];
        const samplingRate = Math.max(1, Math.floor(fontSize / 30)); // 동적 샘플링

        console.log(`Sampling rate: ${samplingRate}`);

        let pixelCount = 0;
        for (let y = 0; y < this.canvas.height; y += samplingRate) {
            for (let x = 0; x < this.canvas.width; x += samplingRate) {
                const index = (y * this.canvas.width + x) * 4;
                const r = pixels[index];
                const g = pixels[index + 1];
                const b = pixels[index + 2];
                const a = pixels[index + 3];

                // 검은색 픽셀 감지 (텍스트 부분)
                const brightness = (r + g + b) / 3;
                if (a > 128 && brightness < 200) {
                    pixelCount++;

                    // 3D 좌표로 변환
                    const worldX = (x - this.canvas.width / 2) * this.dominoSpacing * 0.15;
                    const worldZ = (y - this.canvas.height / 2) * this.dominoSpacing * 0.15;

                    coordinates.push({
                        x: worldX,
                        y: 0,
                        z: worldZ,
                        rotation: 0
                    });
                }
            }
        }

        console.log(`Detected ${pixelCount} pixels, created ${coordinates.length} coordinates`);

        if (coordinates.length === 0) {
            console.error('No coordinates generated! Check font rendering.');
            return [];
        }

        // 좌표 최적화 (경로 정렬)
        const optimized = this.optimizePath(coordinates);
        console.log(`Optimized to ${optimized.length} dominoes (canvas 방식)`);

        return optimized;
    }

    /**
     * 도미노 경로 최적화 - Z축 우선, 같은 행에서는 X축 정렬
     */
    optimizePath(coordinates) {
        if (coordinates.length === 0) return [];

        // Z축(위에서 아래), X축(왼쪽에서 오른쪽) 순서로 정렬
        coordinates.sort((a, b) => {
            const zDiff = a.z - b.z;
            if (Math.abs(zDiff) < 0.5) {
                return a.x - b.x;
            }
            return zDiff;
        });

        // 각 도미노의 회전 계산 (다음 도미노를 향하도록)
        for (let i = 0; i < coordinates.length - 1; i++) {
            const current = coordinates[i];
            const next = coordinates[i + 1];

            const dx = next.x - current.x;
            const dz = next.z - current.z;

            // 다음 도미노를 향한 각도 계산
            current.rotation = Math.atan2(dx, dz);
        }

        // 마지막 도미노는 이전 도미노와 같은 방향
        if (coordinates.length > 1) {
            coordinates[coordinates.length - 1].rotation =
                coordinates[coordinates.length - 2].rotation;
        }

        return coordinates;
    }

    /**
     * 도미노 사이의 간격이 너무 크면 중간에 도미노 추가
     */
    fillGaps(coordinates, maxGap = 3.0) {
        if (coordinates.length === 0) return coordinates;

        const filled = [coordinates[0]];

        for (let i = 1; i < coordinates.length; i++) {
            const prev = coordinates[i - 1];
            const current = coordinates[i];

            const dx = current.x - prev.x;
            const dz = current.z - prev.z;
            const distance = Math.sqrt(dx * dx + dz * dz);

            if (distance > maxGap) {
                // 중간에 도미노 추가
                const steps = Math.ceil(distance / (maxGap * 0.7));
                for (let step = 1; step < steps; step++) {
                    const t = step / steps;
                    filled.push({
                        x: prev.x + dx * t,
                        y: 0,
                        z: prev.z + dz * t,
                        rotation: Math.atan2(dx, dz)
                    });
                }
            }

            filled.push(current);
        }

        console.log(`Gap filling: ${coordinates.length} -> ${filled.length} dominoes`);
        return filled;
    }

    /**
     * 통계 정보
     */
    getStatistics(coordinates) {
        if (coordinates.length === 0) {
            return {
                count: 0,
                bounds: { minX: 0, maxX: 0, minZ: 0, maxZ: 0 },
                center: { x: 0, z: 0 }
            };
        }

        const xs = coordinates.map(c => c.x);
        const zs = coordinates.map(c => c.z);

        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        const minZ = Math.min(...zs);
        const maxZ = Math.max(...zs);

        return {
            count: coordinates.length,
            bounds: { minX, maxX, minZ, maxZ },
            center: {
                x: (minX + maxX) / 2,
                z: (minZ + maxZ) / 2
            },
            width: maxX - minX,
            depth: maxZ - minZ
        };
    }

    /**
     * 디버그 정보 문자열 생성
     */
    getDebugInfo(coordinates) {
        const stats = this.getStatistics(coordinates);
        return `
도미노 개수: ${stats.count}
영역 크기: ${stats.width.toFixed(1)} x ${stats.depth.toFixed(1)}
중심점: (${stats.center.x.toFixed(1)}, ${stats.center.z.toFixed(1)})
범위 X: ${stats.bounds.minX.toFixed(1)} ~ ${stats.bounds.maxX.toFixed(1)}
범위 Z: ${stats.bounds.minZ.toFixed(1)} ~ ${stats.bounds.maxZ.toFixed(1)}
        `.trim();
    }
}
