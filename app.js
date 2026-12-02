(() => {
  const rings = [700, 2000, 5000];
  const input = document.getElementById('industry-search');
  const datalist = document.getElementById('industry-list');
  const status = document.getElementById('search-status');
  const candidateList = document.getElementById('candidate-list');
  const title = document.getElementById('map-title');
  const resultsSubtitle = document.getElementById('results-subtitle');
  const map = L.map('map', { zoomControl: true, scrollWheelZoom: true, preferCanvas: true, zoomSnap: 0.25 }).setView([36.3, 127.8], 7);
  const boundaryPane = map.createPane('boundaries');
  boundaryPane.style.zIndex = 350;
  const industrialBoundaryPane = map.createPane('industrial-boundaries');
  industrialBoundaryPane.style.zIndex = 370;
  const circlePane = map.createPane('circles');
  circlePane.style.zIndex = 410;
  const industryPane = map.createPane('industrial-sites');
  industryPane.style.zIndex = 540;
  const schoolPane = map.createPane('schools');
  schoolPane.style.zIndex = 620;
  const sitePane = map.createPane('site');
  sitePane.style.zIndex = 650;
  const canvas = L.canvas({ padding: 0.35, pane: 'schools' });
  const industryCanvas = L.canvas({ padding: 0.35, pane: 'industrial-sites' });
  const industrialBoundaryCanvas = L.canvas({ padding: 0.35, pane: 'industrial-boundaries' });
  const selection = L.layerGroup().addTo(map);
  const gridCellSize = 0.05;
  let industries = [];
  let schools = [];
  let highSchools = [];
  let hospitals = [];
  let emergencyFacilities = [];
  let hubCategories = [];
  let hubPoiCount = 0;
  let poiCoverage = new Set();
  let networkData = { byIndustry: {} };
  let entropyData = { records: [], missingEntropyCount: 0 };
  let radiusFacilityData = { byIndustry: {} };
  let radiusFacilityScores = [];
  let radiusConstructionYears = {};
  let post2014IndustryNames = [];
  let mixIndexRecords = [];
  let radiusQuadrantPoints = [];
  let radiusQuadrantMedians = null;
  let quadrantMap = null;
  let quadrantMapBounds = null;
  let quadrantIndustryLayer = null;
  let quadrantPointLayer = null;
  let showQuadrantPoints = false;
  let activeQuadrantKey = 'high-high';
  let industrialBoundaryById = new Map();
  let schoolGrid = new Map();
  let highSchoolGrid = new Map();
  let hospitalGrid = new Map();
  let emergencyGrid = new Map();

  const esc = (text) => String(text ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const haversine = (aLat, aLon, bLat, bLon) => {
    const rad = Math.PI / 180;
    const dLat = (bLat - aLat) * rad;
    const dLon = (bLon - aLon) * rad;
    const v = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
    return 6371008.8 * 2 * Math.atan2(Math.sqrt(v), Math.sqrt(1 - v));
  };
  const ringAreaMeters = coordinates => {
    const radius = 6371008.8;
    const radians = Math.PI / 180;
    let sum = 0;
    for (let index = 0; index < coordinates.length - 1; index++) {
      const [lon1, lat1] = coordinates[index];
      const [lon2, lat2] = coordinates[index + 1];
      sum += (lon2 - lon1) * radians * (2 + Math.sin(lat1 * radians) + Math.sin(lat2 * radians));
    }
    return Math.abs(sum * radius * radius / 2);
  };
  const geometryAreaMeters = geometry => {
    if (!geometry) return 0;
    const polygonArea = rings => Math.max(0, ringAreaMeters(rings[0]) - rings.slice(1).reduce((sum, ring) => sum + ringAreaMeters(ring), 0));
    if (geometry.type === 'Polygon') return polygonArea(geometry.coordinates);
    if (geometry.type === 'MultiPolygon') return geometry.coordinates.reduce((sum, polygon) => sum + polygonArea(polygon), 0);
    return 0;
  };
  const setStatus = (text, error = false) => {
    status.textContent = text;
    status.classList.toggle('error', error);
  };
  const normalizeName = text => text.replace(/\s+/g, '').toLocaleLowerCase('ko-KR');

  function buildSchoolGrid() {
    schoolGrid = new Map();
    for (const school of schools) {
      const key = `${Math.floor(school.lat / gridCellSize)}:${Math.floor(school.lon / gridCellSize)}`;
      if (!schoolGrid.has(key)) schoolGrid.set(key, []);
      schoolGrid.get(key).push(school);
    }
  }

  function buildHighSchoolGrid() {
    highSchoolGrid = new Map();
    for (const school of highSchools) {
      const key = `${Math.floor(school.lat / gridCellSize)}:${Math.floor(school.lon / gridCellSize)}`;
      if (!highSchoolGrid.has(key)) highSchoolGrid.set(key, []);
      highSchoolGrid.get(key).push(school);
    }
  }

  function buildHospitalGrid() {
    hospitalGrid = new Map();
    for (const hospital of hospitals) {
      const key = `${Math.floor(hospital.lat / gridCellSize)}:${Math.floor(hospital.lon / gridCellSize)}`;
      if (!hospitalGrid.has(key)) hospitalGrid.set(key, []);
      hospitalGrid.get(key).push(hospital);
    }
  }

  function buildEmergencyGrid() {
    emergencyGrid = new Map();
    for (const facility of emergencyFacilities) {
      const key = `${Math.floor(facility.lat / gridCellSize)}:${Math.floor(facility.lon / gridCellSize)}`;
      if (!emergencyGrid.has(key)) emergencyGrid.set(key, []);
      emergencyGrid.get(key).push(facility);
    }
  }

  function nearbyHospitalCounts(site) {
    const latCell = Math.floor(site.lat / gridCellSize);
    const lonCell = Math.floor(site.lon / gridCellSize);
    const counts = [0, 0, 0];
    for (let latOffset = -2; latOffset <= 2; latOffset++) {
      for (let lonOffset = -2; lonOffset <= 2; lonOffset++) {
        const cell = hospitalGrid.get(`${latCell + latOffset}:${lonCell + lonOffset}`) || [];
        for (const hospital of cell) {
          const distance = haversine(site.lat, site.lon, hospital.lat, hospital.lon);
          for (let i = 0; i < rings.length; i++) if (distance <= rings[i]) counts[i]++;
        }
      }
    }
    return counts;
  }

  function nearbyEmergencyCounts(site) {
    const latCell = Math.floor(site.lat / gridCellSize);
    const lonCell = Math.floor(site.lon / gridCellSize);
    const counts = [0, 0, 0];
    for (let latOffset = -2; latOffset <= 2; latOffset++) {
      for (let lonOffset = -2; lonOffset <= 2; lonOffset++) {
        const cell = emergencyGrid.get(`${latCell + latOffset}:${lonCell + lonOffset}`) || [];
        for (const facility of cell) {
          const distance = haversine(site.lat, site.lon, facility.lat, facility.lon);
          for (let i = 0; i < rings.length; i++) if (distance <= rings[i]) counts[i]++;
        }
      }
    }
    return counts;
  }

  function nearbyHighSchoolCounts(site) {
    const latCell = Math.floor(site.lat / gridCellSize);
    const lonCell = Math.floor(site.lon / gridCellSize);
    const counts = [0, 0, 0];
    for (let latOffset = -2; latOffset <= 2; latOffset++) {
      for (let lonOffset = -2; lonOffset <= 2; lonOffset++) {
        const cell = highSchoolGrid.get(`${latCell + latOffset}:${lonCell + lonOffset}`) || [];
        for (const school of cell) {
          const distance = haversine(site.lat, site.lon, school.lat, school.lon);
          for (let i = 0; i < rings.length; i++) if (distance <= rings[i]) counts[i]++;
        }
      }
    }
    return counts;
  }

  function renderRadiusFacilityTable(site) {
    const body = document.getElementById('radius-facility-count-rows');
    const counts = radiusFacilityData.byIndustry[String(site.id)];
    const groups = [
      { label: '교육', items: [{ key: 'schools', label: '초·중·고등학교', radius: 2500 }, { key: 'universities', label: '대학교', radius: 11300 }] },
      { label: '보육', items: [{ key: 'childcare', label: '어린이집', radius: 2500 }, { key: 'kindergarten', label: '유치원', radius: 2500 }] },
      { label: '상업', items: [{ key: 'convenience', label: '편의점', radius: 2500 }, { key: 'large_mart', label: '대형마트', radius: 6300 }, { key: 'market', label: '시장', radius: 6300 }, { key: 'restaurant', label: '음식점', radius: 6300 }] },
      { label: '의료', items: [{ key: 'hospital_clinic', label: '병·의원', radius: 6300 }, { key: 'emergency', label: '응급의료시설', radius: 6300 }, { key: 'general_hospital', label: '종합병원', radius: 11300 }] },
      { label: '복지', items: [{ key: 'residential_welfare', label: '어린이·여성·노인·장애인 복지시설', radius: 2500 }] },
      { label: '문화·체육', items: [
        { key: 'library', label: '도서관', radius: 2500 }, { key: 'sports', label: '체육시설', radius: 2500 },
        { key: 'cafe', label: '카페', radius: 2500 }, { key: 'movie_theater', label: '영화관', radius: 2500 },
        { key: 'performance_exhibition', label: '공연·전시시설', radius: 6300 }, { key: 'youth_training', label: '청소년수련시설', radius: 6300 }
      ] }
    ];
    body.replaceChildren();
    for (const group of groups) {
      group.items.forEach((item, index) => {
        const row = document.createElement('tr');
        if (index === 0) {
          row.classList.add('group-start');
          const groupCell = document.createElement('th');
          groupCell.scope = 'rowgroup';
          groupCell.rowSpan = group.items.length;
          groupCell.textContent = group.label;
          row.append(groupCell);
        }
        const nameCell = document.createElement('th');
        nameCell.scope = 'row';
        nameCell.textContent = item.label;
        row.append(nameCell);
        const radiusCell = document.createElement('td');
        radiusCell.textContent = `${(item.radius / 1000).toFixed(1)}km`;
        row.append(radiusCell);
        const countCell = document.createElement('td');
        const value = counts && Object.prototype.hasOwnProperty.call(counts, item.key) ? Number(counts[item.key]) : null;
        countCell.textContent = value === null || !Number.isFinite(value) ? '-' : value.toLocaleString();
        row.append(countCell);
        body.append(row);
      });
    }
  }

  function renderRadiusFacilityRankings() {
    const facilityTypes = Object.keys(radiusFacilityData.radiusMeters || {});
    const rawSites = industries.map(site => {
      const counts = radiusFacilityData.byIndustry[String(site.id)];
      if (!counts) return null;
      const totalFacilities = facilityTypes.reduce((sum, key) => sum + (Number(counts[key]) || 0), 0);
      return { ...site, facilityCounts: counts, totalFacilities };
    }).filter(Boolean);
    const maxima = facilityTypes.map(key => Math.max(0, ...rawSites.map(site => Number(site.facilityCounts[key]) || 0)));
    const activeTypeIndexes = maxima.map((maximum, index) => maximum > 0 ? index : -1).filter(index => index >= 0);
    radiusFacilityScores = rawSites.map(site => {
      const normalizedSum = activeTypeIndexes.reduce((sum, index) => {
        const key = facilityTypes[index];
        return sum + (Number(site.facilityCounts[key]) || 0) / maxima[index];
      }, 0);
      return { ...site, balancedFacilityScore: activeTypeIndexes.length ? normalizedSum / activeTypeIndexes.length * 100 : 0 };
    });
    const byTotal = [...radiusFacilityScores].sort((a, b) =>
      b.totalFacilities - a.totalFacilities || a.name.localeCompare(b.name, 'ko') || String(a.id).localeCompare(String(b.id))
    ).slice(0, 50);
    const byBalancedScore = [...radiusFacilityScores].sort((a, b) =>
      b.balancedFacilityScore - a.balancedFacilityScore || a.totalFacilities - b.totalFacilities || a.name.localeCompare(b.name, 'ko') || String(a.id).localeCompare(String(b.id))
    ).slice(0, 50);
    renderSiteRankRows('radius-rank-total', byTotal, 'totalFacilities', Math.max(1, ...byTotal.map(site => site.totalFacilities)), 'rank-track-radius-total', '개');
    renderSiteRankRows('radius-rank-balanced', byBalancedScore, 'balancedFacilityScore', 100, 'rank-track-radius-balanced', '점');
  }

  const normalizeIndustryName = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const smartGreenIndustryNames = [
    '\uacbd\ub0a8\ucc3d\uc6d0\uc0b0\ub2e8','\ubc18\uc6d4\uc2dc\ud654\uc0b0\ub2e8','\uc778\ucc9c\ub0a8\ub3d9\uc0b0\ub2e8','\uacbd\ubd81\uad6c\ubbf8\uc0b0\ub2e8','\uad11\uc8fc\ucca8\ub2e8\uc0b0\ub2e8','\ub300\uad6c\uc131\uc11c\uc0b0\ub2e8','\uc804\ub0a8\uc5ec\uc218\uc0b0\ub2e8','\ubd80\uc0b0\uba85\uc9c0\ub179\uc0b0\uc0b0\ub2e8','\uc6b8\uc0b0\ubbf8\ud3ec\uc0b0\ub2e8','\uc804\ubd81\uad70\uc0b0\uc0b0\ub2e8','\uacbd\ubd81\ud3ec\ud56d\uc0b0\ub2e8','\ub300\uc804\uc0b0\ub2e8','\uc804\ub0a8\ub300\ubd88\uc0b0\ub2e8','\ucda9\ub0a8\ucc9c\uc548\uc0b0\ub2e8','\ucda9\ubd81\uccad\uc8fc\uc0b0\ub2e8','\uc804\ub0a8\uad11\uc591\uc0b0\ub2e8','\ubd80\uc0b0\uc2e0\ud3c9\uc7a5\ub9bc\uc0b0\ub2e8','\uc778\ucc9c\uc8fc\uc548\ubd80\ud3c9\uc0b0\ub2e8','\uac15\uc6d0\ud6c4\ud3c9\uc0b0\ub2e8','\uacbd\ub0a8\uc0ac\ucc9c\uc0b0\ub2e8','\uc804\ubd81\uc804\uc8fc\uc0b0\ub2e8','\ucda9\ub0a8\uc544\uc0b0\ubd80\uace1\uc0b0\ub2e8','\ucda9\ubd81\ucda9\uc8fc\uc81c1\uc0b0\ub2e8','\uacbd\ub0a8\ub9c8\uc0b0\uc0b0\ub2e8','\ucda9\ub0a8\uc544\uc0b0\ubd80\uace1\uc0b0\ub2e8','\ucda9\ubd81\ucda9\uc8fc\uc81c1\uc0b0\ub2e8','\uacbd\ub0a8\ub9c8\uc0b0\ub2e8','\uc81c\uc8fc\ucca8\ub2e8\uacfc\ud559','\uc644\uc8fc','\ubb38\ub9c9'
  ].map(normalizeIndustryName);
  const nameMatchesList = (industryName, names) => {
    const candidate = normalizeIndustryName(industryName);
    return !!candidate && names.some(name => name && (candidate.includes(name) || name.includes(candidate)));
  };

  function renderRadiusQuadrant(chartId = 'radius-quadrant-chart', medianNoteId = 'radius-quadrant-median-note', missingNoteId = 'radius-quadrant-missing-note', options = {}) {
    const siteById = new Map(industries.map(site => [String(site.id), site]));
    const scoreById = new Map(radiusFacilityScores.map(site => [String(site.id), site.balancedFacilityScore]));
    const points = entropyData.records.map(record => {
      const site = siteById.get(String(record.id));
      const score = scoreById.get(String(record.id));
      if (!site || score === undefined || !Number.isFinite(record.entropy)) return null;
      return { ...site, entropy: record.entropy, balancedFacilityScore: score, constructionYear: radiusConstructionYears[String(record.id)] };
    }).filter(Boolean);
    const chartPoints = points;
    const host = document.getElementById(chartId);
    const medianNote = document.getElementById(medianNoteId);
    const missingNote = document.getElementById(missingNoteId);
    missingNote.textContent = options.matchedOnly
      ? `엑셀 목록과 이름이 일치하는 산업단지 ${chartPoints.length.toLocaleString()}곳 · 엔트로피 결측 데이터 ${Number(entropyData.missingEntropyCount || 0).toLocaleString()}개 제외`
      : `엔트로피 결측 데이터 ${Number(entropyData.missingEntropyCount || 0).toLocaleString()}개는 그래프에서 제외했습니다.`;
    host.replaceChildren();
    if (!chartPoints.length) {
      host.textContent = '그래프에 표시할 데이터가 없습니다.';
      return;
    }
    const median = values => {
      const sorted = [...values].sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    };
    const medianEntropy = median(chartPoints.map(point => point.entropy));
    const medianScore = median(chartPoints.map(point => point.balancedFacilityScore));
    if (!options.matchedOnly) {
      radiusQuadrantPoints = chartPoints;
      radiusQuadrantMedians = { entropy: medianEntropy, score: medianScore };
    }
    const width = 1000;
    const height = 590;
    const margin = { top: 42, right: 28, bottom: 88, left: 98 };
    const plotWidth = width - margin.left - margin.right;
    const plotHeight = height - margin.top - margin.bottom;
    const x = value => margin.left + value * plotWidth;
    const scoreToLogScale = value => Math.log1p(Math.max(0, value)) / Math.log1p(100);
    const y = value => margin.top + (1 - scoreToLogScale(value)) * plotHeight;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `산업단지 ${chartPoints.length}곳의 엔트로피 지수와 시설 종류 균형 가중점수 4사분면`);
    const add = (tag, attributes = {}, text = '') => {
      const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
      if (text) element.textContent = text;
      svg.append(element);
      return element;
    };
    add('title', {}, '4사분면: 엔트로피 지수와 시설 개수 균형 가중점수');
    for (const tick of [0, 1, 2, 5, 10, 20, 50, 100]) {
      const py = y(tick);
      add('line', { x1: margin.left, y1: py, x2: width - margin.right, y2: py, class: 'quadrant-gridline' });
      add('text', { x: margin.left - 12, y: py + 4, class: 'quadrant-tick', 'text-anchor': 'end' }, String(tick));
    }
    for (let tick = 0; tick <= 5; tick++) {
      const value = tick / 5;
      const px = x(value);
      add('line', { x1: px, y1: margin.top, x2: px, y2: height - margin.bottom, class: 'quadrant-gridline' });
      add('text', { x: px, y: height - margin.bottom + 23, class: 'quadrant-tick', 'text-anchor': 'middle' }, value.toFixed(1));
    }
    add('line', { x1: margin.left, y1: margin.top, x2: margin.left, y2: height - margin.bottom, class: 'quadrant-axis' });
    add('line', { x1: margin.left, y1: height - margin.bottom, x2: width - margin.right, y2: height - margin.bottom, class: 'quadrant-axis' });
    const medianX = x(medianEntropy);
    const medianY = y(medianScore);
    add('line', { x1: medianX, y1: margin.top, x2: medianX, y2: height - margin.bottom, class: 'quadrant-median' });
    add('line', { x1: margin.left, y1: medianY, x2: width - margin.right, y2: medianY, class: 'quadrant-median' });
    add('text', { x: margin.left + plotWidth * 0.25, y: margin.top + 19, class: 'quadrant-label', 'text-anchor': 'middle' }, '엔트로피 낮음 · 가중점수 높음');
    add('text', { x: margin.left + plotWidth * 0.75, y: margin.top + 19, class: 'quadrant-label', 'text-anchor': 'middle' }, '엔트로피 높음 · 가중점수 높음');
    add('text', { x: margin.left + plotWidth * 0.25, y: height - margin.bottom - 12, class: 'quadrant-label', 'text-anchor': 'middle' }, '엔트로피 낮음 · 가중점수 낮음');
    add('text', { x: margin.left + plotWidth * 0.75, y: height - margin.bottom - 12, class: 'quadrant-label', 'text-anchor': 'middle' }, '엔트로피 높음 · 가중점수 낮음');
    add('text', { x: margin.left + plotWidth / 2, y: height - 24, class: 'quadrant-axis-label', 'text-anchor': 'middle' }, '엔트로피 지수 (h4_entropy_0to1)');
    add('text', { x: 25, y: margin.top + plotHeight / 2, class: 'quadrant-axis-label', 'text-anchor': 'middle', transform: `rotate(-90 25 ${margin.top + plotHeight / 2})` }, '시설 개수 균형 가중점수 (로그 축 · 원점수 0~100)');
    const tooltip = document.createElement('div');
    tooltip.className = 'quadrant-tooltip';
    tooltip.hidden = true;
    const showTooltip = (event, point) => {
      const yearLabel = options.matchedOnly ? ` · 지정일 ${point.constructionYear}년` : '';
      tooltip.textContent = `${point.name} · 엔트로피 ${point.entropy.toFixed(3)} · 가중점수 ${point.balancedFacilityScore.toFixed(1)}${yearLabel}`;
      tooltip.hidden = false;
      const bounds = host.getBoundingClientRect();
      tooltip.style.left = `${Math.min(bounds.width - 260, Math.max(8, event.clientX - bounds.left + 12))}px`;
      tooltip.style.top = `${Math.max(4, event.clientY - bounds.top - 36)}px`;
    };
    for (const point of chartPoints) {
      const highEntropy = point.entropy >= medianEntropy;
      const highScore = point.balancedFacilityScore >= medianScore;
      const isHighlightedYear = Number.isFinite(options.highlightAfterYear) && Number.isFinite(point.constructionYear) && point.constructionYear >= options.highlightAfterYear;
      const isHighlighted2014 = options.highlightMode === 'post2014' && nameMatchesList(point.name, post2014IndustryNames);
      const isHighlightedSmartGreen = options.highlightMode === 'smartGreen' && nameMatchesList(point.name, smartGreenIndustryNames);
      const fill = (isHighlightedYear || isHighlighted2014 || isHighlightedSmartGreen) ? '#e53935' : (highScore ? (highEntropy ? '#168f83' : '#3779c4') : (highEntropy ? '#df8a45' : '#9064bd'));
      const dot = add('circle', {
        cx: x(point.entropy), cy: y(point.balancedFacilityScore), r: 3.1, fill,
        class: 'quadrant-point', tabindex: 0, role: 'button',
        'aria-label': `${point.name}, 엔트로피 ${point.entropy.toFixed(3)}, 가중점수 ${point.balancedFacilityScore.toFixed(1)}${options.matchedOnly ? `, 지정일 ${point.constructionYear}년` : ''}`
      });
      const titleNode = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      titleNode.textContent = `${point.name} · 엔트로피 ${point.entropy.toFixed(3)} · 가중점수 ${point.balancedFacilityScore.toFixed(1)}${options.matchedOnly ? ` · 지정일 ${point.constructionYear}년` : ''}`;
      dot.append(titleNode);
      dot.addEventListener('pointerenter', event => showTooltip(event, point));
      dot.addEventListener('pointermove', event => showTooltip(event, point));
      dot.addEventListener('pointerleave', () => { tooltip.hidden = true; });
      dot.addEventListener('focus', event => showTooltip(event, point));
      dot.addEventListener('blur', () => { tooltip.hidden = true; });
      dot.addEventListener('click', () => {
        candidateList.hidden = true;
        input.value = point.name;
        selectIndustry(point);
        document.getElementById('map').scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      dot.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); dot.click(); }
      });
    }
    host.append(svg, tooltip);
    if (chartId === 'radius-quadrant-copy-chart') renderScoreComparisons(chartPoints);
    medianNote.textContent = `점선은 중앙값 기준입니다 · 엔트로피 ${medianEntropy.toFixed(3)} · 가중점수 ${medianScore.toFixed(1)}`;
  }

  function renderScoreComparisons(points) {
    const host = document.getElementById('radius-score-comparisons'); if (!host) return;
    const groups = [
      { title: '2013\ub144 \uc774\ud6c4 \uc0b0\uc5c5\ub2e8\uc9c0 \u00b7 \uc6a9\ub3c4\ubcf5\ud569\uc810\uc218', test: p => Number.isFinite(p.constructionYear) && p.constructionYear >= 2013, metric: 'entropy' },
      { title: '\uc2a4\ub9c8\ud2b8\uadf8\ub9b0 \uc0b0\uc5c5\ub2e8\uc9c0 \u00b7 \uc6a9\ub3c4\ubcf5\ud569\uc810\uc218', test: p => nameMatchesList(p.name, smartGreenIndustryNames), metric: 'entropy' },
      { title: '2013\ub144 \uc774\ud6c4 \uc0b0\uc5c5\ub2e8\uc9c0 \u00b7 \uac00\uc911\uc2dc\uc124\uc810\uc218', test: p => Number.isFinite(p.constructionYear) && p.constructionYear >= 2013, metric: 'balancedFacilityScore' },
      { title: '\uc2a4\ub9c8\ud2b8\uadf8\ub9b0 \uc0b0\uc5c5\ub2e8\uc9c0 \u00b7 \uac00\uc911\uc2dc\uc124\uc810\uc218', test: p => nameMatchesList(p.name, smartGreenIndustryNames), metric: 'balancedFacilityScore' }
    ];
    host.replaceChildren();
    for (const group of groups) {
      const included=points.filter(group.test), excluded=points.filter(p=>!group.test(p));
      const avg=rows=>rows.length?rows.reduce((sum,p)=>sum+p[group.metric],0)/rows.length:0;
      const values=[avg(included),avg(excluded)], max=Math.max(...values,1);
      const card=document.createElement('article'); card.className='score-comparison-card';
      const heading=document.createElement('h3'); heading.textContent=group.title; card.append(heading);
      const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'); svg.setAttribute('viewBox','0 0 520 148'); svg.setAttribute('role','img');
      svg.setAttribute('aria-label',`${group.title}: ${values[0].toFixed(2)} / ${values[1].toFixed(2)}`);
      values.forEach((value,i)=>{
        const y=36+i*52, width=Math.max(1,value/max*330);
        const label=document.createElementNS(svg.namespaceURI,'text'); label.setAttribute('x','8'); label.setAttribute('y',String(y+16)); label.setAttribute('class','score-bar-label'); label.textContent=`${i?'\ub098\uba38\uc9c0':'\ub300\uc0c1'} ${[included,excluded][i].length.toLocaleString()}\uacf3`; svg.append(label);
        const bar=document.createElementNS(svg.namespaceURI,'rect'); bar.setAttribute('x','150'); bar.setAttribute('y',String(y)); bar.setAttribute('width',String(width)); bar.setAttribute('height','24'); bar.setAttribute('rx','5'); bar.setAttribute('fill',i?'#8b9bb2':'#e53935'); svg.append(bar);
        const val=document.createElementNS(svg.namespaceURI,'text'); val.setAttribute('x',String(160+width)); val.setAttribute('y',String(y+17)); val.setAttribute('class','score-bar-value'); val.textContent=value.toFixed(2); svg.append(val);
      }); card.append(svg); host.append(card);
    }
  }

  const mixIndexDefinitions = [
    { key: 'hhi', label: 'HHI' }, { key: 'dis', label: 'DIS' }, { key: 'bal', label: 'BAL' },
    { key: 'atk', label: 'ATK' }, { key: 'exposure', label: '\ub178\ucd9c\uc9c0\uc218' },
    { key: 'gini', label: '\uc9c0\ub2c8' }, { key: 'cluster', label: '\uad70\uc9d1\uc9c0\uc218' }
  ];
  function isMixIndexCohort(record, mode, siteById) {
    const id=String(record.id), site=siteById.get(id), year=Number(radiusConstructionYears[id]), name=site?.name||record.name;
    if(mode==='post2000') return Number.isFinite(year)&&year>=2000;
    if(mode==='post2010') return Number.isFinite(year)&&year>=2010;
    if(mode==='post2014') return nameMatchesList(name,post2014IndustryNames);
    if(mode==='smartGreen') return nameMatchesList(name,smartGreenIndustryNames);
    return false;
  }
  function renderMixIndexAnalysis() {
    const siteById=new Map(industries.map(site=>[String(site.id),site]));
    const base=mixIndexRecords.filter(row=>siteById.has(String(row.id))&&Number.isFinite(row.entropy));
    renderMixIndexComparisons(base,siteById);
    const quadrantRecords=base.map(row=>{
      const counts=networkData.byIndustry?.[String(row.id)]?.counts;
      if(!counts)return null;
      let total=0,found=false;
      const addAtFiveKm=values=>{if(Array.isArray(values)&&Number.isFinite(Number(values[2]))){total+=Number(values[2]);found=true;}};
      for(const [key,value] of Object.entries(counts)){
        if(key==='hub') Object.values(value||{}).forEach(addAtFiveKm);
        else addAtFiveKm(value);
      }
      return found?{...row,facilityCount:total}:null;
    }).filter(Boolean);
    renderMixIndexQuadrants(quadrantRecords,siteById);
  }
  function renderMixIndexComparisons(records,siteById) {
    const host=document.getElementById('mix-index-comparison-charts'); if(!host)return;
    host.replaceChildren();
    const cohorts=[
      {mode:'post2014',title:'2014\ub144 \uc774\ud6c4 \uc870\uc131 \ub300 \ub098\uba38\uc9c0'},
      {mode:'smartGreen',title:'\uc2a4\ub9c8\ud2b8\uadf8\ub9b0 \ub300 \ub098\uba38\uc9c0'}
    ];
    for(const cohort of cohorts){
      const card=document.createElement('article');card.className='mix-index-card';
      const heading=document.createElement('h4');heading.textContent=cohort.title;card.append(heading);
      const legend=document.createElement('div');legend.className='mix-index-bar-legend';
      legend.innerHTML='<span><i class="mix-target-swatch"></i>\ub300\uc0c1</span><span><i class="mix-rest-swatch"></i>\ub098\uba38\uc9c0</span>';
      const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 660 150');svg.setAttribute('role','img');
      const cohortRows=records.filter(row=>isMixIndexCohort(row,cohort.mode,siteById));
      for(let i=0;i<mixIndexDefinitions.length;i++){
        const def=mixIndexDefinitions[i],y=9+i*19;
        const target=cohortRows.filter(row=>Number.isFinite(row.indices?.[def.key]));
        const rest=records.filter(row=>!isMixIndexCohort(row,cohort.mode,siteById)&&Number.isFinite(row.indices?.[def.key]));
        const mean=items=>items.length?items.reduce((sum,row)=>sum+row.indices[def.key],0)/items.length:0, values=[mean(target),mean(rest)];
        const label=document.createElementNS(svg.namespaceURI,'text');label.setAttribute('x','5');label.setAttribute('y',String(y+13));label.setAttribute('class','mix-index-label');label.textContent=def.label;svg.append(label);
        for(let j=0;j<2;j++){
          const barY=y+j*7,w=Math.max(values[j]>0?1:0,values[j]*390);
          const bar=document.createElementNS(svg.namespaceURI,'rect');bar.setAttribute('x','82');bar.setAttribute('y',String(barY));bar.setAttribute('width',String(w));bar.setAttribute('height','5');bar.setAttribute('rx','3');bar.setAttribute('fill',j?'#8b9bb2':'#e53935');svg.append(bar);
          const val=document.createElementNS(svg.namespaceURI,'text');val.setAttribute('x',String(88+w));val.setAttribute('y',String(barY+5));val.setAttribute('class','mix-index-value');val.textContent=`${values[j].toFixed(3)} (n=${[target,rest][j].length})`;svg.append(val);
        }
      }
      svg.setAttribute('aria-label',`${cohort.title}, 7\uAC1C \uC9C0\uD45C \uD3C9\uADE0 \uBE44\uAD50`);
      const caption=document.createElement('p');caption.className='mix-index-scale-note';caption.textContent='\ud3c9\uade0 \uc9c0\ud45c\uac12 (0\u20131)';
      card.append(heading,legend,svg,caption);host.append(card);
    }
  }
  function renderMixIndexQuadrants(records,siteById) {
    const host=document.getElementById('mix-index-quadrants');if(!host)return;
    const toggles=[
      {input:document.getElementById('mix-index-post-2000'),mode:'post2000'},
      {input:document.getElementById('mix-index-post-2010'),mode:'post2010'},
      {input:document.getElementById('mix-index-post-2014'),mode:'post2014'},
      {input:document.getElementById('mix-index-smart-green'),mode:'smartGreen'}
    ];
    const facilityMax=Math.max(1,...records.map(row=>row.facilityCount));
    const y=value=>18+(1-Math.log1p(Math.max(0,value))/Math.log1p(facilityMax))*(270-18-40);
    const draw=()=>{
      const active=toggles.find(item=>item.input.checked);host.replaceChildren();
      for(const def of mixIndexDefinitions){
        const points=records.filter(row=>Number.isFinite(row.indices?.[def.key])&&Number.isFinite(row.facilityCount));if(!points.length)continue;
        const median=values=>{const sorted=[...values].sort((a,b)=>a-b),m=Math.floor(sorted.length/2);return sorted.length%2?sorted[m]:(sorted[m-1]+sorted[m])/2;};
        const medX=median(points.map(row=>row.indices[def.key])),medFacilities=median(points.map(row=>row.facilityCount));
        const w=390,h=270,m={top:18,right:12,bottom:40,left:58},pw=w-m.left-m.right;
        const x=value=>m.left+value*pw;
        const card=document.createElement('article');card.className='mix-index-quadrant-card';
        const title=document.createElement('h4');title.textContent=def.label;card.append(title);
        const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox',`0 0 ${w} ${h}`);svg.setAttribute('role','img');
        svg.setAttribute('aria-label',`${def.label}: ${def.label} \uc9c0\ud45c\uac12\uacfc 5km \uc774\ub0b4 \uc2dc\uc124 \uac1c\uc218 4\uc0ac\ubd84\uba74, ${points.length}\uac1c \uc0b0\uc5c5\ub2e8\uc9c0`);
        for(const tick of [0,0.5,1]){
          const gx=document.createElementNS(svg.namespaceURI,'line');gx.setAttribute('x1',String(x(tick)));gx.setAttribute('x2',String(x(tick)));gx.setAttribute('y1',String(m.top));gx.setAttribute('y2',String(h-m.bottom));gx.setAttribute('class','mix-index-gridline');svg.append(gx);
          const xt=document.createElementNS(svg.namespaceURI,'text');xt.setAttribute('x',String(x(tick)));xt.setAttribute('y',String(h-m.bottom+16));xt.setAttribute('text-anchor','middle');xt.setAttribute('class','mix-index-tick');xt.textContent=tick.toFixed(1);svg.append(xt);
        }
        const yTicks=[...new Set([0,1,10,100,1000,facilityMax].filter(value=>value<=facilityMax))];
        for(const tick of yTicks){
          const gy=document.createElementNS(svg.namespaceURI,'line');gy.setAttribute('x1',String(m.left));gy.setAttribute('x2',String(w-m.right));gy.setAttribute('y1',String(y(tick)));gy.setAttribute('y2',String(y(tick)));gy.setAttribute('class','mix-index-gridline');svg.append(gy);
          const yt=document.createElementNS(svg.namespaceURI,'text');yt.setAttribute('x',String(m.left-7));yt.setAttribute('y',String(y(tick)+3));yt.setAttribute('text-anchor','end');yt.setAttribute('class','mix-index-tick');yt.textContent=Math.round(tick).toLocaleString();svg.append(yt);
        }
        const mx=document.createElementNS(svg.namespaceURI,'line');mx.setAttribute('x1',String(x(medX)));mx.setAttribute('x2',String(x(medX)));mx.setAttribute('y1',String(m.top));mx.setAttribute('y2',String(h-m.bottom));mx.setAttribute('class','mix-index-median');svg.append(mx);
        const my=document.createElementNS(svg.namespaceURI,'line');my.setAttribute('x1',String(m.left));my.setAttribute('x2',String(w-m.right));my.setAttribute('y1',String(y(medFacilities)));my.setAttribute('y2',String(y(medFacilities)));my.setAttribute('class','mix-index-median');svg.append(my);
        for(const row of points){
          const highX=row.indices[def.key]>=medX,highY=row.facilityCount>=medFacilities,highlighted=!!active&&isMixIndexCohort(row,active.mode,siteById);
          const dot=document.createElementNS(svg.namespaceURI,'circle');dot.setAttribute('cx',String(x(row.indices[def.key])));dot.setAttribute('cy',String(y(row.facilityCount)));dot.setAttribute('r',highlighted?'3.5':'2.3');dot.setAttribute('fill',highlighted?'#e53935':(highY?(highX?'#168f83':'#3779c4'):(highX?'#df8a45':'#9064bd')));dot.setAttribute('fill-opacity',highlighted?'0.95':'0.58');svg.append(dot);
        }
        const xl=document.createElementNS(svg.namespaceURI,'text');xl.setAttribute('x',String(m.left+pw/2));xl.setAttribute('y',String(h-5));xl.setAttribute('text-anchor','middle');xl.setAttribute('class','mix-index-axis-label');xl.textContent=def.label;svg.append(xl);
        const note=document.createElement('p');note.className='mix-index-median-note';note.textContent=`n=${points.length.toLocaleString()} \u00b7 \uc9c0\ud45c \uc911\uc559\uac12 ${medX.toFixed(3)} \u00b7 \uc2dc\uc124 \uc911\uc559\uac12 ${Math.round(medFacilities).toLocaleString()}`;
        card.append(svg,note);host.append(card);
      }
    };
    toggles.forEach(toggle=>toggle.input.addEventListener('change',()=>{if(toggle.input.checked)toggles.forEach(other=>{if(other!==toggle)other.input.checked=false;});draw();}));
    draw();
  }

  function quadrantKey(point) {
    const highEntropy = point.entropy >= radiusQuadrantMedians.entropy;
    const highScore = point.balancedFacilityScore >= radiusQuadrantMedians.score;
    return highEntropy ? (highScore ? 'high-high' : 'high-low') : (highScore ? 'low-high' : 'low-low');
  }

  function fitQuadrantMapToCountry() {
    if (!quadrantMap || !quadrantMapBounds?.isValid()) return;
    requestAnimationFrame(() => {
      quadrantMap.invalidateSize({ pan: false });
      quadrantMap.fitBounds(quadrantMapBounds, { padding: [20, 20], maxZoom: 7, animate: false });
    });
  }

  function renderQuadrantBoundaryMap(sigunguBoundaries, industrialBoundaries) {
    const mapHost = document.getElementById('quadrant-map');
    quadrantMap = L.map(mapHost, { zoomControl: true, scrollWheelZoom: true, preferCanvas: true, zoomSnap: 0.25 }).setView([36.3, 127.8], 7);
    const districtPane = quadrantMap.createPane('quadrant-districts');
    districtPane.style.zIndex = 350;
    const selectedBoundaryPane = quadrantMap.createPane('quadrant-selected-industries');
    selectedBoundaryPane.style.zIndex = 420;
    const pointPane = quadrantMap.createPane('quadrant-industry-points');
    pointPane.style.zIndex = 440;
    const districtCanvas = L.canvas({ padding: 0.35, pane: 'quadrant-districts' });
    const industryCanvas = L.canvas({ padding: 0.35, pane: 'quadrant-selected-industries' });
    const pointCanvas = L.canvas({ padding: 0.45, pane: 'quadrant-industry-points' });
    const districtLayer = L.geoJSON(sigunguBoundaries, {
      pane: 'quadrant-districts',
      renderer: districtCanvas,
      interactive: true,
      style: { color: '#9aa9bd', weight: 0.8, opacity: 0.9, fillColor: '#edf2f8', fillOpacity: 0.72, lineJoin: 'round' },
      onEachFeature: (feature, layer) => layer.bindTooltip(feature.properties.name || feature.properties.name_eng || '', { sticky: true, direction: 'top' })
    }).addTo(quadrantMap);
    quadrantPointLayer = L.layerGroup();
    quadrantIndustryLayer = L.geoJSON(null, {
      pane: 'quadrant-selected-industries',
      renderer: industryCanvas,
      interactive: true,
      style: feature => ({ color: feature.properties.mapColor, weight: 1.5, opacity: 1, fillColor: feature.properties.mapColor, fillOpacity: 0.7, lineJoin: 'round' }),
      onEachFeature: (feature, layer) => {
        const point = feature.properties.quadrantPoint;
        layer.bindTooltip(`${esc(point.name)} · 엔트로피 ${point.entropy.toFixed(3)} · 점수 ${point.balancedFacilityScore.toFixed(1)}`, { sticky: true, direction: 'top' });
      }
    }).addTo(quadrantMap);
    const colors = { 'high-high': '#168f83', 'low-high': '#3779c4', 'high-low': '#df8a45', 'low-low': '#9064bd' };
    const labels = {
      'high-high': '엔트로피 높음 · 점수 높음',
      'low-high': '엔트로피 낮음 · 점수 높음',
      'high-low': '엔트로피 높음 · 점수 낮음',
      'low-low': '엔트로피 낮음 · 점수 낮음'
    };
    const boundaryFeatures = industrialBoundaries.features;
    const boundaryIds = new Set(boundaryFeatures.map(feature => String(feature.properties.dan_id)));
    const boundaryPointById = new Map(radiusQuadrantPoints.filter(point => boundaryIds.has(String(point.id))).map(point => [String(point.id), point]));
    const tabs = [...document.querySelectorAll('.quadrant-map-tab')];
    const countNote = document.getElementById('quadrant-map-count');
    const averageAreaNote = document.getElementById('quadrant-map-average-area');
    function selectQuadrant(key) {
      activeQuadrantKey = key;
      for (const tab of tabs) {
        const active = tab.dataset.quadrant === key;
        tab.setAttribute('aria-selected', String(active));
        tab.tabIndex = active ? 0 : -1;
      }
      const selectedPoints = radiusQuadrantPoints.filter(point => quadrantKey(point) === key);
      const selectedFeatures = boundaryFeatures.flatMap(feature => {
        const point = boundaryPointById.get(String(feature.properties.dan_id));
        if (!point || quadrantKey(point) !== key) return [];
        return [{
          ...feature,
          properties: { ...feature.properties, mapColor: colors[key], quadrantPoint: point }
        }];
      });
      const areaByIndustry = new Map();
      for (const feature of selectedFeatures) {
        const id = String(feature.properties.dan_id);
        areaByIndustry.set(id, (areaByIndustry.get(id) || 0) + geometryAreaMeters(feature.geometry));
      }
      const areas = [...areaByIndustry.values()].filter(area => area > 0);
      if (areas.length) {
        const averageSquareMeters = areas.reduce((sum, area) => sum + area, 0) / areas.length;
        const averageHectares = averageSquareMeters / 10000;
        averageAreaNote.textContent = `선택 사분면 산업단지 평균 면적: ${averageHectares.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}ha (${(averageSquareMeters / 1000000).toLocaleString('ko-KR', { maximumFractionDigits: 2 })}km²) · 경계 자료 ${areas.length.toLocaleString()}곳 기준`;
      } else {
        averageAreaNote.textContent = '선택 사분면에서 면적을 계산할 산업단지 경계가 없습니다.';
      }
      quadrantIndustryLayer.clearLayers();
      quadrantPointLayer.clearLayers();
      if (showQuadrantPoints) {
        quadrantMap.removeLayer(quadrantIndustryLayer);
        quadrantPointLayer.addTo(quadrantMap);
        const pointSites = selectedPoints.filter(point => Number.isFinite(point.lat) && Number.isFinite(point.lon));
        for (const point of pointSites) {
          L.circleMarker([point.lat, point.lon], {
            pane: 'quadrant-industry-points', renderer: pointCanvas, radius: 8,
            color: '#ffffff', weight: 2, fillColor: colors[key], fillOpacity: 0.97,
            bubblingMouseEvents: false
          }).bindTooltip(`${esc(point.name)} · 엔트로피 ${point.entropy.toFixed(3)} · 점수 ${point.balancedFacilityScore.toFixed(1)}`, { sticky: true, direction: 'top' }).addTo(quadrantPointLayer);
        }
        countNote.textContent = `${labels[key]} · 산업단지 ${selectedPoints.length.toLocaleString()}곳 · 점 표시 ${pointSites.length.toLocaleString()}곳`;
      } else {
        quadrantMap.removeLayer(quadrantPointLayer);
        quadrantIndustryLayer.addTo(quadrantMap);
        quadrantIndustryLayer.addData({ type: 'FeatureCollection', features: selectedFeatures });
        const missingBoundaryCount = selectedPoints.length - selectedFeatures.length;
        countNote.textContent = `${labels[key]} · 산업단지 ${selectedPoints.length.toLocaleString()}곳 · 경계 표시 ${selectedFeatures.length.toLocaleString()}곳${missingBoundaryCount ? ` · 경계 없음 ${missingBoundaryCount.toLocaleString()}곳` : ''}`;
      }
    }
    for (const [index, tab] of tabs.entries()) {
      tab.addEventListener('click', () => selectQuadrant(tab.dataset.quadrant));
      tab.addEventListener('keydown', event => {
        let nextIndex = index;
        if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
        else if (event.key === 'ArrowLeft') nextIndex = (index + tabs.length - 1) % tabs.length;
        else if (event.key === 'Home') nextIndex = 0;
        else if (event.key === 'End') nextIndex = tabs.length - 1;
        else return;
        event.preventDefault();
        tabs[nextIndex].focus();
        selectQuadrant(tabs[nextIndex].dataset.quadrant);
      });
    }
    const pointToggle = document.getElementById('quadrant-point-toggle');
    pointToggle.addEventListener('change', () => {
      showQuadrantPoints = pointToggle.checked;
      selectQuadrant(activeQuadrantKey);
    });
    selectQuadrant('high-high');
    quadrantMapBounds = districtLayer.getBounds();
    quadrantMap.attributionControl.addAttribution('시군구 경계: <a href="https://github.com/southkorea/southkorea-maps">KOSTAT 2018 · southkorea-maps</a>');
    if (!document.getElementById('page-2-panel').hidden) fitQuadrantMapToCountry();
  }

  function renderRankings() {
    const facilityTypes = ['elementary', 'middle', 'highSchools', 'hospitals', 'emergency', ...hubCategories.map(category => category.key)];
    const siteCounts = industries.map(site => {
      const metrics = networkData.byIndustry[site.id]?.counts || {};
      const typeCounts = facilityTypes.map(key => key in (metrics.hub || {})
        ? metrics.hub[key] || [0, 0, 0]
        : metrics[key] || [0, 0, 0]);
      return { ...site, typeCounts };
    });

    rings.forEach((radius, index) => {
      const typeMaxima = facilityTypes.map((_, typeIndex) => Math.max(0, ...siteCounts.map(site => site.typeCounts[typeIndex][index] || 0)));
      const activeTypeCount = typeMaxima.filter(maximum => maximum > 0).length;
      const scoredSites = siteCounts.map(site => {
        const rawTotal = site.typeCounts.reduce((sum, values) => sum + (Number(values[index]) || 0), 0);
        const normalized = site.typeCounts.reduce((sum, values, typeIndex) => {
          const maximum = typeMaxima[typeIndex];
          return sum + (maximum ? (Number(values[index]) || 0) / maximum : 0);
        }, 0);
        return { ...site, rawTotal, score: activeTypeCount ? normalized / activeTypeCount * 100 : 0 };
      });
      const byHighScore = [...scoredSites].sort((a, b) =>
        b.score - a.score || b.rawTotal - a.rawTotal || a.name.localeCompare(b.name, 'ko') || String(a.id).localeCompare(String(b.id))
      );
      const byLowScore = [...scoredSites].sort((a, b) =>
        a.score - b.score || a.rawTotal - b.rawTotal || a.name.localeCompare(b.name, 'ko') || String(a.id).localeCompare(String(b.id))
      );
      for (const [kind, sites] of [['top', byHighScore.slice(0, 10)], ['bottom', byLowScore.slice(0, 10)]]) {
        const container = document.getElementById(`rank-${kind}-${radius}`);
        container.replaceChildren();
        for (const [rank, site] of sites.entries()) {
          const row = document.createElement('button');
          row.type = 'button';
          row.className = 'rank-row';
          row.setAttribute('aria-label', `${rank + 1}위 ${site.name}, 시설 유형 균형 점수 ${site.score.toFixed(1)}점, 전체 시설 ${site.rawTotal}개. 눌러 지도에서 선택`);
          row.title = `${site.name} · ${site.id} · 균형 점수 ${site.score.toFixed(1)}점 · 전체 시설 ${site.rawTotal.toLocaleString()}개`;
          const number = document.createElement('span');
          number.className = 'rank-number';
          number.textContent = String(rank + 1).padStart(2, '0');
          const main = document.createElement('span');
          main.className = 'rank-main';
          const name = document.createElement('span');
          name.className = 'rank-name';
          name.textContent = site.name;
          const track = document.createElement('span');
          track.className = `rank-track radius-${radius}`;
          const bar = document.createElement('span');
          bar.className = 'rank-bar';
          bar.style.width = site.score ? `${Math.max(2, site.score)}%` : '0%';
          track.append(bar);
          main.append(name, track);
          const totalLabel = document.createElement('span');
          totalLabel.className = 'rank-total';
          totalLabel.textContent = `${site.score.toFixed(1)}`;
          row.append(number, main, totalLabel);
          row.addEventListener('click', () => {
            candidateList.hidden = true;
            input.value = site.name;
            selectIndustry(site);
            document.getElementById('map').scrollIntoView({ behavior: 'smooth', block: 'center' });
          });
          container.append(row);
        }
      }
    });
    renderInsideRankings();
    renderWeightedRankings();
  }

  function totalFacilityCount(metrics, radiusIndex) {
    let total = 0;
    for (const key of ['elementary', 'middle', 'highSchools', 'hospitals', 'emergency']) {
      total += Number(metrics[key]?.[radiusIndex]) || 0;
    }
    for (const values of Object.values(metrics.hub || {})) total += Number(values[radiusIndex]) || 0;
    return total;
  }

  function totalInsideFacilityCount(insideCounts) {
    if (!insideCounts) return null;
    let total = 0;
    for (const key of ['elementary', 'middle', 'highSchools', 'hospitals', 'emergency']) {
      total += Number(insideCounts[key]) || 0;
    }
    for (const count of Object.values(insideCounts.hub || {})) total += Number(count) || 0;
    return total;
  }

  function renderSiteRankRows(containerId, sites, valueKey, maximum, styleName, unit) {
    const container = document.getElementById(containerId);
    container.replaceChildren();
    for (const [index, site] of sites.entries()) {
      const value = site[valueKey];
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'rank-row';
      row.setAttribute('aria-label', `${index + 1}위 ${site.name}, ${value.toLocaleString()}${unit}. 눌러 지도에서 선택`);
      row.title = `${site.name} · ${site.id} · ${value.toLocaleString()}${unit}`;
      const number = document.createElement('span');
      number.className = 'rank-number';
      number.textContent = String(index + 1).padStart(2, '0');
      const main = document.createElement('span');
      main.className = 'rank-main';
      const name = document.createElement('span');
      name.className = 'rank-name';
      name.textContent = site.name;
      const track = document.createElement('span');
      track.className = `rank-track ${styleName}`;
      const bar = document.createElement('span');
      bar.className = 'rank-bar';
      bar.style.width = value ? `${Math.max(2, value / Math.max(1, maximum) * 100)}%` : '0%';
      track.append(bar);
      main.append(name, track);
      const label = document.createElement('span');
      label.className = 'rank-total';
      label.textContent = value.toLocaleString();
      row.append(number, main, label);
      row.addEventListener('click', () => {
        candidateList.hidden = true;
        input.value = site.name;
        selectIndustry(site);
        document.getElementById('map').scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      container.append(row);
    }
  }

  function renderInsideRankings() {
    const sites = industries.map(site => {
      const insideCounts = networkData.byIndustry[site.id]?.insideFacilityCounts;
      return { ...site, insideTotal: totalInsideFacilityCount(insideCounts) };
    }).filter(site => site.insideTotal !== null);
    const byHigh = [...sites].sort((a, b) => b.insideTotal - a.insideTotal || a.name.localeCompare(b.name, 'ko') || String(a.id).localeCompare(String(b.id)));
    const byLow = [...sites].sort((a, b) => a.insideTotal - b.insideTotal || a.name.localeCompare(b.name, 'ko') || String(a.id).localeCompare(String(b.id)));
    const maximum = Math.max(1, ...sites.map(site => site.insideTotal));
    renderSiteRankRows('rank-inside-top', byHigh.slice(0, 10), 'insideTotal', maximum, 'rank-track-inside', '곳');
    renderSiteRankRows('rank-inside-bottom', byLow.slice(0, 10), 'insideTotal', maximum, 'rank-track-inside', '곳');
  }

  function renderWeightedRankings() {
    const sites = industries.map(site => {
      const record = networkData.byIndustry[site.id];
      const insideTotal = totalInsideFacilityCount(record?.insideFacilityCounts);
      if (insideTotal === null) return null;
      const metrics = record?.counts || {};
      const counts700 = totalFacilityCount(metrics, 0);
      const counts2000 = totalFacilityCount(metrics, 1);
      const counts5000 = totalFacilityCount(metrics, 2);
      return { ...site, weightedScore: counts700 * 3 + counts2000 * 2 + counts5000 + insideTotal * 4 };
    }).filter(Boolean).sort((a, b) => b.weightedScore - a.weightedScore || a.name.localeCompare(b.name, 'ko') || String(a.id).localeCompare(String(b.id))).slice(0, 50);
    const maximum = Math.max(1, ...sites.map(site => site.weightedScore));
    renderSiteRankRows('rank-weighted-top', sites, 'weightedScore', maximum, 'rank-track-weighted', '점');
  }

  function renderEntropyQuadrant() {
    const industriesById = new Map(industries.map(site => [String(site.id), site]));
    let unavailableScoreCount = 0;
    const points = entropyData.records.map(record => {
      const site = industriesById.get(String(record.id));
      const data = networkData.byIndustry[String(record.id)];
      const insideTotal = totalInsideFacilityCount(data?.insideFacilityCounts);
      if (!site || insideTotal === null) { unavailableScoreCount++; return null; }
      const metrics = data?.counts || {};
      const weightedScore = totalFacilityCount(metrics, 0) * 3
        + totalFacilityCount(metrics, 1) * 2
        + totalFacilityCount(metrics, 2)
        + insideTotal * 4;
      if (!(weightedScore > 0) || !Number.isFinite(record.entropy)) { unavailableScoreCount++; return null; }
      return { ...site, entropy: record.entropy, weightedScore };
    }).filter(Boolean);
    const host = document.getElementById('entropy-quadrant-chart');
    const note = document.getElementById('entropy-missing-note');
    note.textContent = `결측 데이터 ${Number((entropyData.missingEntropyCount || 0) + unavailableScoreCount).toLocaleString()}개는 그래프에서 제외했습니다.`;
    host.replaceChildren();
    if (!points.length) {
      host.textContent = '그래프에 표시할 데이터가 없습니다.';
      return;
    }

    const sortedMedian = values => {
      const ordered = [...values].sort((a, b) => a - b);
      const middle = Math.floor(ordered.length / 2);
      return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
    };
    const medianEntropy = sortedMedian(points.map(point => point.entropy));
    const medianScore = sortedMedian(points.map(point => point.weightedScore));
    const width = 1000;
    const height = 590;
    const margin = { top: 42, right: 28, bottom: 88, left: 98 };
    const plotWidth = width - margin.left - margin.right;
    const plotHeight = height - margin.top - margin.bottom;
    const x = value => margin.left + value * plotWidth;
    const maxScore = Math.max(...points.map(point => point.weightedScore));
    const yMax = 10 ** Math.ceil(Math.log10(maxScore * 1.02));
    const y = value => margin.top + (1 - Math.log10(Math.max(1, value)) / Math.log10(yMax)) * plotHeight;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `산업단지 ${points.length}곳의 엔트로피 지수와 시설 접근 가중 점수 사분면 그래프`);
    const add = (tag, attributes = {}, text = '') => {
      const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
      if (text) element.textContent = text;
      svg.append(element);
      return element;
    };
    add('title', {}, '용도 혼합 엔트로피와 시설 접근 가중 점수 사분면');

    const scoreTicks = [1, 10, 100, 1000, 10000, 100000, 1000000].filter(value => value < yMax);
    for (const value of scoreTicks) {
      const py = y(value);
      add('line', { x1: margin.left, y1: py, x2: width - margin.right, y2: py, class: 'quadrant-gridline' });
      add('text', { x: margin.left - 12, y: py + 4, class: 'quadrant-tick', 'text-anchor': 'end' }, value.toLocaleString());
    }
    for (let tick = 0; tick <= 5; tick++) {
      const value = tick / 5;
      const px = x(value);
      add('line', { x1: px, y1: margin.top, x2: px, y2: height - margin.bottom, class: 'quadrant-gridline' });
      add('text', { x: px, y: height - margin.bottom + 23, class: 'quadrant-tick', 'text-anchor': 'middle' }, value.toFixed(1));
    }
    add('line', { x1: margin.left, y1: margin.top, x2: margin.left, y2: height - margin.bottom, class: 'quadrant-axis' });
    add('line', { x1: margin.left, y1: height - margin.bottom, x2: width - margin.right, y2: height - margin.bottom, class: 'quadrant-axis' });

    const medianX = x(medianEntropy);
    const medianY = y(medianScore);
    add('line', { x1: medianX, y1: margin.top, x2: medianX, y2: height - margin.bottom, class: 'quadrant-median' });
    add('line', { x1: margin.left, y1: medianY, x2: width - margin.right, y2: medianY, class: 'quadrant-median' });
    const labelStyle = 'quadrant-label';
    add('text', { x: margin.left + plotWidth * 0.25, y: margin.top + 19, class: labelStyle, 'text-anchor': 'middle' }, '엔트로피 낮음 · 접근성 높음');
    add('text', { x: margin.left + plotWidth * 0.75, y: margin.top + 19, class: labelStyle, 'text-anchor': 'middle' }, '엔트로피 높음 · 접근성 높음');
    add('text', { x: margin.left + plotWidth * 0.25, y: height - margin.bottom - 12, class: labelStyle, 'text-anchor': 'middle' }, '엔트로피 낮음 · 접근성 낮음');
    add('text', { x: margin.left + plotWidth * 0.75, y: height - margin.bottom - 12, class: labelStyle, 'text-anchor': 'middle' }, '엔트로피 높음 · 접근성 낮음');
    add('text', { x: margin.left + plotWidth / 2, y: height - 24, class: 'quadrant-axis-label', 'text-anchor': 'middle' }, '용도혼합 엔트로피 지수 (h4_entropy_0to1)');
    add('text', { x: 25, y: margin.top + plotHeight / 2, class: 'quadrant-axis-label', 'text-anchor': 'middle', transform: `rotate(-90 25 ${margin.top + plotHeight / 2})` }, '시설 접근 가중 점수 (로그 눈금)');

    const palette = { high: '#168f83', mixed: '#3779c4', low: '#9064bd', lower: '#df8a45' };
    const tooltip = document.createElement('div');
    tooltip.className = 'quadrant-tooltip';
    tooltip.hidden = true;
    const showTooltip = (event, point) => {
      tooltip.textContent = `${point.name} · 엔트로피 ${point.entropy.toFixed(3)} · 접근 점수 ${point.weightedScore.toLocaleString()}`;
      tooltip.hidden = false;
      const bounds = host.getBoundingClientRect();
      tooltip.style.left = `${Math.min(bounds.width - 260, Math.max(8, event.clientX - bounds.left + 12))}px`;
      tooltip.style.top = `${Math.max(4, event.clientY - bounds.top - 36)}px`;
    };
    for (const point of points) {
      const isHighEntropy = point.entropy >= medianEntropy;
      const isHighScore = point.weightedScore >= medianScore;
      const dot = add('circle', {
        cx: x(point.entropy), cy: y(point.weightedScore), r: 4.1,
        fill: isHighScore ? (isHighEntropy ? palette.high : palette.mixed) : (isHighEntropy ? palette.lower : palette.low),
        class: 'quadrant-point', tabindex: 0, role: 'button',
        'aria-label': `${point.name}, 엔트로피 ${point.entropy.toFixed(3)}, 시설 접근 가중 점수 ${point.weightedScore.toLocaleString()}`
      });
      const titleNode = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      titleNode.textContent = `${point.name} · 엔트로피 ${point.entropy.toFixed(3)} · 점수 ${point.weightedScore.toLocaleString()}`;
      dot.append(titleNode);
      dot.addEventListener('pointerenter', event => showTooltip(event, point));
      dot.addEventListener('pointermove', event => showTooltip(event, point));
      dot.addEventListener('pointerleave', () => { tooltip.hidden = true; });
      dot.addEventListener('focus', event => showTooltip(event, point));
      dot.addEventListener('blur', () => { tooltip.hidden = true; });
      dot.addEventListener('click', () => {
        candidateList.hidden = true;
        input.value = point.name;
        selectIndustry(point);
        document.getElementById('map').scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      dot.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); dot.click(); }
      });
    }
    host.append(svg, tooltip);
    document.getElementById('quadrant-median-note').textContent = `점선은 중앙값 기준입니다 · 엔트로피 ${medianEntropy.toFixed(3)} · 가중 점수 ${medianScore.toLocaleString()}`;
  }

  function askToChoose(candidates) {
    candidateList.replaceChildren();
    const prompt = document.createElement('p');
    prompt.className = 'candidate-prompt';
    prompt.textContent = `이름이 같은 산업단지가 ${candidates.length}곳 있습니다. 위치를 선택해 주세요.`;
    candidateList.append(prompt);
    for (const site of candidates) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'candidate-option';
      button.innerHTML = `<span class="candidate-name">${esc(site.name)}</span><span class="candidate-meta">${esc(site.id)} · ${site.lat.toFixed(4)}, ${site.lon.toFixed(4)}</span>`;
      button.addEventListener('click', () => {
        candidateList.hidden = true;
        selectIndustry(site);
      });
      candidateList.append(button);
    }
    candidateList.hidden = false;
    candidateList.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  Promise.all([
    fetch('data.json').then(r => { if (!r.ok) throw new Error('data.json 로드 실패'); return r.json(); }),
    fetch('provinces.geojson').then(r => { if (!r.ok) throw new Error('경계 파일 로드 실패'); return r.json(); }),
    fetch('industrial_boundaries.geojson').then(r => { if (!r.ok) throw new Error('산업단지 경계 데이터 로드 실패'); return r.json(); }),
    fetch('hospitals.json').then(r => { if (!r.ok) throw new Error('병·의원 자료 로드 실패'); return r.json(); }),
    fetch('emergency_facilities.json').then(r => { if (!r.ok) throw new Error('응급의료기관 자료 로드 실패'); return r.json(); }),
    fetch('network_data.json').then(r => { if (!r.ok) throw new Error('OSM 도로망 거리 자료 로드 실패'); return r.json(); }),
    fetch('entropy_data.json').then(r => { if (!r.ok) throw new Error('용도혼합 엔트로피 자료 로드 실패'); return r.json(); }),
    fetch('radius_facility_counts.json').then(r => { if (!r.ok) throw new Error('직선거리 시설 집계 자료 로드 실패'); return r.json(); }),
    fetch('industry-construction-years.json').then(r => { if (!r.ok) throw new Error('산업단지 조성일 자료 로드 실패'); return r.json(); }),
    fetch('data/industrial-2014-plus.json').then(r => { if (!r.ok) throw new Error('post-2014 industrial list failed'); return r.json(); }),
    fetch('data/mix-index-values.json').then(r => { if (!r.ok) throw new Error('mix index data failed'); return r.json(); }),
    fetch('sigungu_boundaries.geojson').then(r => { if (!r.ok) throw new Error('시군구 경계 데이터 로드 실패'); return r.json(); })
  ]).then(([data, boundaries, industrialBoundaries, hospitalData, emergencyData, network, entropy, radiusFacilities, constructionYears, post2014List, mixIndexData, sigunguBoundaries]) => {
    networkData = network;
    entropyData = entropy;
    radiusFacilityData = radiusFacilities;
    radiusConstructionYears = constructionYears.year_by_industry_id || {};
    post2014IndustryNames = post2014List.names || [];
    mixIndexRecords = mixIndexData.records || [];
    industrialBoundaryById = new Map(industrialBoundaries.features.map(feature => [String(feature.properties.dan_id), feature]));
    document.getElementById('network-source').textContent = `거리 집계: 산업단지 경계를 100m 간격 다중 시작점으로 네트워크에 연결해 계산합니다. 경계 안 시설은 0m로 포함하며, 경계 없는 산업단지는 기존 좌표점 시작점을 사용합니다. OSM 기준일 ${networkData.retrieved || '미확인'}`;
    document.getElementById('network-source').textContent = `거리 집계 자료: OpenStreetMap 보행 가능 도로망 · 기준일 ${networkData.retrieved || '미확인'} · 위치를 최근접 도로 노드에 연결해 계산`;
    industries = data.industries.filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lon));
    hubCategories = data.hubCategories || [];
    hubPoiCount = data.hubPoiCount || 0;
    poiCoverage = new Set(data.poiCoverage || []);
    schools = data.schools.filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lon));
    highSchools = (data.highSchools || []).filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lon));
    hospitals = hospitalData.facilities.filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lon));
    emergencyFacilities = emergencyData.facilities.filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lon));
    buildSchoolGrid();
    buildHighSchoolGrid();
    buildHospitalGrid();
    buildEmergencyGrid();
    document.getElementById('hospital-source').textContent = `병·의원 자료: 국립중앙의료원 병·의원 찾기 서비스 · 자료 내려받기 ${hospitalData.retrieved} · 좌표가 확인된 ${hospitals.length.toLocaleString()}개소`;
    document.getElementById('emergency-source').textContent = `응급의료기관 자료: 국립중앙의료원 응급의료정보조회 서비스 · 자료 내려받기 ${emergencyData.retrieved} · 좌표가 확인된 ${emergencyFacilities.length.toLocaleString()}개소`;
    document.getElementById('highschool-source').textContent = `고등학교 위치 자료: 한국교육시설안전원 전국초중등학교위치표준데이터 · 기준일 ${data.schoolReferenceDate || '미제공'} · 좌표 확인 ${highSchools.length.toLocaleString()}개교`;
    for (const item of industries) {
      const option = document.createElement('option');
      option.value = item.name;
      datalist.append(option);
    }
    const regionLayer = L.geoJSON(boundaries, {
      pane: 'boundaries',
      style: { color: '#8291a7', weight: 1.15, opacity: 0.88, fillColor: '#e7edf5', fillOpacity: 0.52, lineJoin: 'round' },
      onEachFeature: (feature, layer) => layer.bindTooltip(feature.properties.name || '', { sticky: true, direction: 'top' })
    }).addTo(map);
    L.geoJSON(industrialBoundaries, {
      pane: 'industrial-boundaries',
      renderer: industrialBoundaryCanvas,
      interactive: false,
      style: { color: '#b54e32', weight: 1, opacity: 0.9, fillColor: '#db8567', fillOpacity: 0.06, lineJoin: 'round' }
    }).addTo(map);
    map.attributionControl.addAttribution('산업단지 경계: 국토교통부 DAM_DAN');
    map.attributionControl.addAttribution('도로망 © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>');
    const boundaryIds = new Set(industrialBoundaries.features.map(feature => String(feature.properties.dan_id)));
    const industryMarkers = L.layerGroup().addTo(map);
    const noBoundaryMarkers = L.layerGroup().addTo(map);
    let noBoundaryCount = 0;
    for (const site of industries) {
      const hasBoundary = boundaryIds.has(String(site.id));
      if (!hasBoundary) noBoundaryCount++;
      L.circleMarker([site.lat, site.lon], {
        pane: 'industrial-sites',
        renderer: industryCanvas,
        radius: hasBoundary ? 5 : 7,
        color: '#ffffff',
        weight: hasBoundary ? 1.2 : 2,
        fillColor: hasBoundary ? '#d99b26' : '#8353c6',
        fillOpacity: 0.96,
        bubblingMouseEvents: false
      })
        .bindTooltip(hasBoundary ? `${site.name} · 지도에서 선택` : `${site.name} · 산업단지 경계 자료 없음 · 지도에서 선택`, { direction: 'top', sticky: true })
        .on('click', () => {
          candidateList.hidden = true;
          input.value = site.name;
          selectIndustry(site);
        })
        .addTo(hasBoundary ? industryMarkers : noBoundaryMarkers);
    }
    const noBoundaryToggle = document.getElementById('toggle-no-boundary');
    document.getElementById('no-boundary-count').textContent = noBoundaryCount.toLocaleString();
    noBoundaryToggle.addEventListener('change', () => {
      if (noBoundaryToggle.checked) noBoundaryMarkers.addTo(map);
      else map.removeLayer(noBoundaryMarkers);
    });
    renderRankings();
    renderEntropyQuadrant();
    renderRadiusFacilityRankings();
    renderRadiusQuadrant();
    renderMixIndexAnalysis();
    const cohortToggles = [
      { input: document.getElementById('post-2000-toggle'), options: () => ({ highlightAfterYear: 2000 }) },
      { input: document.getElementById('post-2010-toggle'), options: () => ({ highlightAfterYear: 2010 }) },
      { input: document.getElementById('post-2014-toggle'), options: () => ({ highlightMode: 'post2014' }) },
      { input: document.getElementById('smart-green-toggle'), options: () => ({ highlightMode: 'smartGreen' }) }
    ];
    const renderMatchedQuadrant = () => {
      const active=cohortToggles.find(item=>item.input.checked);
      renderRadiusQuadrant('radius-quadrant-copy-chart','radius-quadrant-copy-median-note','radius-quadrant-copy-missing-note',active?active.options():{});
    };
    cohortToggles.forEach(toggle=>toggle.input.addEventListener('change',()=>{
      if(toggle.input.checked) cohortToggles.forEach(other=>{if(other!==toggle)other.input.checked=false;});
      renderMatchedQuadrant();
    }));
    renderMatchedQuadrant();
    renderQuadrantBoundaryMap(sigunguBoundaries, industrialBoundaries);
    map.fitBounds(regionLayer.getBounds(), { padding: [18, 18] });
    setStatus(`산업단지 ${industries.length.toLocaleString()}곳이 지도에 표시돼 있습니다. 점을 클릭하거나 이름을 검색하세요.`);
  }).catch(error => setStatus(`지도 자료를 불러오지 못했습니다. ${error.message}`, true));

  function chooseIndustry() {
    const query = input.value.trim();
    candidateList.hidden = true;
    if (!query) {
      setStatus('산업단지 이름을 입력해 주세요.', true);
      input.focus();
      return;
    }
    const normalized = normalizeName(query);
    let candidates = industries.filter(x => normalizeName(x.name) === normalized);
    if (!candidates.length) candidates = industries.filter(x => normalizeName(x.name).includes(normalized));
    if (!candidates.length) {
      setStatus(`“${query}”에 해당하는 산업단지를 찾지 못했습니다. 이름 일부로 다시 검색해 주세요.`, true);
      return;
    }
    if (candidates.length > 1) {
      selection.clearLayers();
      askToChoose(candidates);
      setStatus('검색 결과가 여러 곳입니다. 아래 후보 목록에서 산업단지를 선택해 주세요.');
      return;
    }
    selectIndustry(candidates[0]);
  }

  function selectIndustry(site) {
    selection.clearLayers();
    const networkCounts = networkData.byIndustry[site.id]?.counts || {};
    const insideCounts = networkData.byIndustry[site.id]?.insideFacilityCounts;
    const facilityRows = document.getElementById('facility-count-rows');
    const hubCounts = networkCounts.hub || {};
    const hasPoiData = poiCoverage.has(site.province) || (!site.province && poiCoverage.size > 0);
    const hubLabels = new Map(hubCategories.map(category => [category.key, category.label]));
    const groups = [
      { label: '주거', items: [{ key: 'housing' }] },
      { label: '교통', items: [{ key: 'bus' }, { key: 'rail' }] },
      { label: '보육 및 교육', items: [{ key: 'childcare' }, { label: '초등학교', value: 'elementary' }, { label: '중학교', value: 'middle' }, { label: '고등학교', value: 'highSchools' }, { key: 'education' }] },
      { label: '의료', items: [{ label: '병·의원', value: 'hospitals' }, { label: '응급의료기관', value: 'emergency' }] },
      { label: '상업 및 금융', items: [{ key: 'food_drink' }, { key: 'finance' }] },
      { label: '공원', items: [{ key: 'neighborhood_park' }, { key: 'small_park' }, { key: 'children_park' }, { key: 'waterside_park' }, { key: 'sports_park' }] },
      { label: '복지', items: [{ key: 'welfare' }] },
      { label: '문화 및 체육', items: [{ key: 'sports' }, { key: 'leisure' }, { key: 'beauty' }] },
    ];
    facilityRows.replaceChildren();
    for (const group of groups) {
      group.items.forEach((item, index) => {
        const row = document.createElement('tr');
        if (index === 0) {
          row.classList.add('group-start');
          const groupCell = document.createElement('th');
          groupCell.scope = 'rowgroup';
          groupCell.rowSpan = group.items.length;
          groupCell.textContent = group.label;
          row.append(groupCell);
        }
        const key = item.key;
        const values = item.value ? networkCounts[item.value] || [0, 0, 0] : (hasPoiData ? hubCounts[key] || [0, 0, 0] : null);
        const facilityCell = document.createElement('th');
        facilityCell.scope = 'row';
        facilityCell.textContent = item.label || hubLabels.get(key) || key;
        row.append(facilityCell);
        const insideCell = document.createElement('td');
        const insideValue = item.value ? insideCounts?.[item.value] : insideCounts?.hub?.[key];
        insideCell.textContent = insideCounts ? Number(insideValue || 0).toLocaleString() : '-';
        row.append(insideCell);
        for (let i = 0; i < rings.length; i++) {
          const cell = document.createElement('td');
          cell.textContent = values ? Number(values[i] || 0).toLocaleString() : '-';
          row.append(cell);
        }
        facilityRows.append(row);
      });
    }
    renderRadiusFacilityTable(site);
    // Draw the widest OSM network catchment first so the closer boundaries remain visible.
    const contours = networkData.byIndustry[site.id]?.contours || [];
    for (const index of [...rings.keys()].reverse()) {
      const radius = rings[index];
      const points = contours[index] || [];
      if (points.length < 3) continue;
      L.polygon(points.map(([lon, lat]) => [lat, lon]), {
        pane: 'circles',
        color: radius === 700 ? '#e36e43' : radius === 2000 ? '#6c89b5' : '#95a5bc',
        weight: radius === 700 ? 2 : 1.4,
        opacity: 0.95,
        fillColor: radius === 700 ? '#f4a275' : '#aabbd2',
        fillOpacity: radius === 700 ? 0.10 : 0.035,
        interactive: false,
        smoothFactor: 2
      }).addTo(selection);
    }
    const icon = L.divIcon({ className: '', html: '<div class="site-marker"></div>', iconSize: [24, 24], iconAnchor: [12, 12] });
    L.marker([site.lat, site.lon], { icon, pane: 'site', zIndexOffset: 1000 })
      .bindPopup(`<div class="site-popup"><strong>${esc(site.name)}</strong></div>`)
      .addTo(selection);

    title.textContent = site.name;
    resultsSubtitle.textContent = `${site.name} 기준 · 각 반경 안의 누적 시설 수`;
    setStatus('선택한 산업단지의 시설별 거리를 표에 갱신했습니다.');
    input.value = site.name;
    const boundary = industrialBoundaryById.get(String(site.id));
    const focusBounds = boundary
      ? L.geoJSON(boundary).getBounds()
      : L.latLngBounds([site.lat, site.lon], [site.lat, site.lon]);
    map.fitBounds(focusBounds.pad(boundary ? 0.08 : 0.085), { maxZoom: 13, animate: true });
  }

  const pageTabs = [...document.querySelectorAll('.page-tab[role="tab"]')];
  function activatePageTab(selectedTab, moveFocus = false) {
    for (const tab of pageTabs) {
      const selected = tab === selectedTab;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      document.getElementById(tab.getAttribute('aria-controls')).hidden = !selected;
    }
    if (selectedTab.id === 'tab-page-2' && quadrantMap) {
      fitQuadrantMapToCountry();
    }
    if (moveFocus) selectedTab.focus();
  }
  for (const [index, tab] of pageTabs.entries()) {
    tab.addEventListener('click', () => activatePageTab(tab));
    tab.addEventListener('keydown', event => {
      let nextIndex = index;
      if (event.key === 'ArrowRight') nextIndex = (index + 1) % pageTabs.length;
      else if (event.key === 'ArrowLeft') nextIndex = (index + pageTabs.length - 1) % pageTabs.length;
      else if (event.key === 'Home') nextIndex = 0;
      else if (event.key === 'End') nextIndex = pageTabs.length - 1;
      else return;
      event.preventDefault();
      activatePageTab(pageTabs[nextIndex], true);
    });
  }

  document.getElementById('search-button').addEventListener('click', chooseIndustry);
  input.addEventListener('keydown', event => { if (event.key === 'Enter') chooseIndustry(); });
})();
