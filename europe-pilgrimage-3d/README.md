# 유럽 성지순례 2026 · 3D 위성 지도 (Relive 스타일)

2026년 4월 18일 – 5월 2일 유럽 성지순례(이탈리아 · 프랑스 · 스페인 · 포르투갈)를
**실제 위성사진 + 3D 지형(DEM) 위를 드론처럼 날아가는 플라이오버**로 감상하는 웹앱입니다.

- 바로 보기: https://jjodash2011-sketch.github.io/europe-pilgrimage-3d/
- 저장소: https://github.com/jjodash2011-sketch/europe-pilgrimage-3d

## 무엇이 들어 있나

| 파일 | 설명 |
|---|---|
| `index.html` | 단일 진입 페이지 (MapLibre GL JS 5.24.2 CDN, Hahmlet 서체) |
| `styles.css` | HUD · 슬라이드쇼 · 순례기 · 엔딩 스타일 |
| `app.js` | 타임라인 · 드론 카메라 · 슬라이드쇼 · 순례기 · 엔딩 |
| `data.js` | 30개 스팟(EXIF GPS) · 28개 구간(OSRM 실도로 27 + 항공 1) · 14일 순례기 원문 |
| `photos/01.jpg ~ 30.jpg` | 순례 사진 30장 |

### 데이터
- **스팟 30곳** — 사진 EXIF(GPS·촬영시각) 기준, 지도 위 29곳 + 인천공항 1곳
- **도로 27구간 2,453.4 km** — OSRM 실제 도로 경로 (OpenStreetMap)
- **항공 1구간 900.3 km** — 8 아시시 → 9 몬세라트 (4/22 로마 → 바르셀로나 항공 구간)
- **합계 3,353.7 km · 14일 · 4개국**
- **순례기** — 순례단 동반 신부 김동우 비오로 신부님의 날짜별 순례기 원문 + 맺음말

### 지도
- 위성: Esri World Imagery + World Boundaries and Places 라벨
- 지형: Esri World Topo Map (상단 🛰️/🗺️ 버튼으로 전환)
- 3D 지형: AWS Terrain Tiles (Terrarium DEM), 과장 1.6배
- 하늘: MapLibre `sky` 레이어 + fog

## 조작
- ▶ 재생/⏸ · ⏮ 처음부터 · ◀ 이전 · ▶ 다음 · 속도 `0.5x / 1x / 2x` · 진행 슬라이더
- 이동 중: 3D 위성 지도 위로 금빛 경로가 그려지며 드론 카메라가 bearing 을 따라 회전 (pitch 58~64°)
- 도착(하차) 후: 0.5초 멈췄다가 **그 날의 사진들(1~3장)이 큰 슬라이드쇼**로 열림
  - ◀ 이전 / ⏸ / 다음 ▶ / 🗺 지도로(건너뛰기) / ▫ 작게(작은 폴라로이드 카드로 보기)
  - 사진 한 장 2.9초(1x 기준, 속도 연동), 끝나면 자동으로 지도로 복귀 → 다음 경로 출발
- 상단: ⤢ 전체 보기 · 📅 날짜(날짜별 순례기 한 단락) · 🛰️ 위성/지형 · ☰ 일정 · 📖 순례기
- 마지막 스팟 뒤: 엔딩 요약 카드 (3,353.7 km · 2,453.4 도로 + 900.3 항공 · 4개국 · 하이라이트 6장 · 맺음말 · 📖 순례기 전체 읽기)

## 사진 모드
- 기본 `bundle`: `photos/` 폴더의 사진을 사용
- `?local=1` 또는 사진 로드 실패 시: 기기에서 사진(01.jpg~30.jpg) 선택 (폴더 선택 / 파일 선택 / 드래그)
- `data.js` 의 `meta.photoMode` 를 `"local"` 로 바꾸면 배포 시 사진 없이 경로만 공개 가능

## 출처
- 위성/지형: © Esri, Maxar, Earthstar Geographics · © OpenStreetMap contributors
- 지형 DEM: AWS Open Data — Elevation Tiles (Mapzen Terrarium)
- 도로 경로: OSRM (Open Source Routing Machine) / OpenStreetMap
- 순례기: 순례단 동반 신부 김동우 비오로 신부님
