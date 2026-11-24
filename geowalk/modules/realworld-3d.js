// Реальная геометрия рядом с игроком: дороги в метрах, спокойная вода,
// трава, городская мебель и лес. Источник — вектор OpenMapTiles и OSM.
(function () {
    "use strict";

    const M_PER_DEG_LAT = 111320;
    const DEG = Math.PI / 180;
    const SOURCE = "openmaptiles";

    const OSM_CAP = {
        tree: 150,
        shrub: 60,
        rock: 36,
        lamp: 70,
        bench: 40,
        fountain: 12,
        bus: 16,
        play: 10,
        memorial: 12
    };

    const NEAR_RADIUS_M = 200;
    const REBUILD_MOVE_M = 20;
    const TREE_REBUILD_MOVE_M = 70;
    const TREE_RADIUS_M = 360;
    const DRAPE_STEP_M = 5;
    const DRAPE_MAX_TRIS = 40000;
    const OVERLAY_OPACITY = 0.3;
    const RESNAP_EVERY_S = 1.5;
    const ELEV_CELL_M = 3;
    const ELEV_CACHE_MAX = 80000;
    const OSM_QUERY_M = 420;
    const OSM_RELOAD_M = 200;

    let mapRef = null;
    let group = null;
    let originHooked = false;
    let lastLng = null;
    let lastLat = null;
    let treeMat = null;
    let grassMat = null;
    let grassGeom = null;
    let treeGeom = null;
    let bushMat = null;
    const FUR_LAYERS = 9;
    const FUR_BASE_M = -0.3;
    const FUR_HEIGHT_M = 0.85;
    const furMats = [];
    let pinGeom = null;
    let pinHeadGeom = null;
    const shared = new Set();
    const overlayMats = new Map();
    const elevCache = new Map();
    let dynamic = [];
    let treeDynamic = [];
    let billboards = [];
    let anchors = [];
    let treeLng = null;
    let treeLat = null;
    let unsettled = false;
    let resnapClock = 0;
    let settleTries = 0;
    let treePoints = [];
    let cityProps = [];
    let parkingRings = [];
    let treeRows = [];
    let houseNums = [];
    let cityKit = null;
    let osmLoaded = null;
    let osmRetryAt = 0;
    let treeToken = 0;
    let treeFlight = false;
    let grassPolys = [];
    let poiPoints = [];
    let pitchPads = [];
    let warnedOverpass = false;

    function t3() { return window.THREE; }
    function three() { return window.GeowalkThree; }

    function distM(lng, lat, lng2, lat2) {
        const cos = Math.cos(lat * DEG) || 1e-6;
        const dx = (lng2 - lng) * M_PER_DEG_LAT * cos;
        const dy = (lat2 - lat) * M_PER_DEG_LAT;
        return Math.hypot(dx, dy);
    }

    function offsetLL(lng, lat, east, north) {
        const cos = Math.cos(lat * DEG) || 1e-6;
        return {
            lng: lng + east / (M_PER_DEG_LAT * cos),
            lat: lat + north / M_PER_DEG_LAT
        };
    }

    function hash01(n) {
        const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
        return s - Math.floor(s);
    }

    function pointInRing(x, y, ring) {
        let inside = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const xi = ring[i][0], yi = ring[i][1];
            const xj = ring[j][0], yj = ring[j][1];
            if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-12) + xi)) inside = !inside;
        }
        return inside;
    }

    function thinRing(ring, maxPts) {
        if (!ring || ring.length <= maxPts) return ring;
        const step = Math.ceil(ring.length / maxPts);
        const out = [];
        for (let i = 0; i < ring.length; i += step) out.push(ring[i]);
        const last = ring[ring.length - 1];
        const tail = out[out.length - 1];
        if (!tail || tail[0] !== last[0] || tail[1] !== last[1]) out.push(last);
        return out;
    }

    function ringBBox(ring) {
        let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
        for (let i = 0; i < ring.length; i++) {
            const p = ring[i];
            if (p[0] < minx) minx = p[0];
            if (p[0] > maxx) maxx = p[0];
            if (p[1] < miny) miny = p[1];
            if (p[1] > maxy) maxy = p[1];
        }
        return { minx, miny, maxx, maxy };
    }

    function bboxHits(b, lng, lat, radius) {
        const cos = Math.cos(lat * DEG) || 1e-6;
        const dLng = radius / (M_PER_DEG_LAT * cos);
        const dLat = radius / M_PER_DEG_LAT;
        return !(b.maxx < lng - dLng || b.minx > lng + dLng || b.maxy < lat - dLat || b.miny > lat + dLat);
    }

    function polysOf(geom) {
        if (!geom) return [];
        if (geom.type === "Polygon") return [geom.coordinates];
        if (geom.type === "MultiPolygon") return geom.coordinates || [];
        return [];
    }

    function featKey(f) {
        const g = f && f.geometry;
        if (!g || !g.coordinates) return "";
        let p = null;
        if (g.type === "Point") p = g.coordinates;
        else if (g.type === "LineString") p = g.coordinates[0];
        else if (g.type === "MultiLineString") p = g.coordinates[0] && g.coordinates[0][0];
        else if (g.type === "Polygon") p = g.coordinates[0] && g.coordinates[0][0];
        else if (g.type === "MultiPolygon") p = g.coordinates[0] && g.coordinates[0][0] && g.coordinates[0][0][0];
        if (!p) return g.type + ":" + (f.id || "");
        const len = g.coordinates.length || 0;
        return g.type + ":" + p[0].toFixed(5) + ":" + p[1].toFixed(5) + ":" + len;
    }

    function queryLayer(sourceLayer) {
        if (!mapRef || !mapRef.getSource || !mapRef.getSource(SOURCE)) return [];
        try {
            return mapRef.querySourceFeatures(SOURCE, { sourceLayer: sourceLayer }) || [];
        } catch (e) {
            return [];
        }
    }

    function dedupe(features) {
        const seen = new Set();
        const out = [];
        for (let i = 0; i < features.length; i++) {
            const f = features[i];
            const k = featKey(f);
            if (!k || seen.has(k)) continue;
            seen.add(k);
            out.push(f);
        }
        return out;
    }

    function poiHex(cls, sub) {
        const k = ((sub || "") + " " + (cls || "")).toLowerCase();
        if (/park|garden|wood|tree|forest/.test(k)) return 0x3f9a48;
        if (/cafe|restaurant|food|fast_food|bar|pub|bier/.test(k)) return 0xe08a3c;
        if (/hospital|pharmacy|doctor|clinic/.test(k)) return 0xd24b4b;
        if (/school|college|university|library|kindergarten/.test(k)) return 0x3d7ec4;
        if (/fuel|parking|charging/.test(k)) return 0xd4b03a;
        if (/shop|mall|supermarket|convenience|clothes/.test(k)) return 0x4aa0d0;
        if (/bus|rail|station|ferry|tram|subway/.test(k)) return 0xf0d35a;
        if (/hotel|lodging|attraction|museum|tourism|viewpoint/.test(k)) return 0xc47ad4;
        return 0xf4f0e4;
    }

    function featName(p) {
        if (!p) return "";
        const n = p["name:latin"] || p.name_en || p.name || p["name:en"] || "";
        return String(n).replace(/\s+/g, " ").trim();
    }

    function cameraLocal() {
        const T = three();
        if (!T || !T.geoToLocal || !mapRef) return null;
        let lng = lastLng;
        let lat = lastLat;
        const ok = (ll) => ll && isFinite(ll.lng) && isFinite(ll.lat);
        try {
            if (mapRef.transform && typeof mapRef.transform.getCameraLngLat === "function") {
                const ll = mapRef.transform.getCameraLngLat();
                if (ok(ll)) { lng = ll.lng; lat = ll.lat; }
            }
        } catch (e) { /* камера ещё не готова */ }
        if (lng == null || lat == null) return null;
        return T.geoToLocal(lng, lat, 0);
    }

    function markShared(obj) {
        shared.add(obj);
        return obj;
    }

    function overlayMat(hex) {
        let mat = overlayMats.get(hex);
        if (mat) return mat;
        const T = t3();
        mat = new T.MeshBasicMaterial({
            color: hex,
            transparent: true,
            opacity: OVERLAY_OPACITY,
            side: T.DoubleSide,
            polygonOffset: true,
            polygonOffsetFactor: -8,
            polygonOffsetUnits: -160,
            depthWrite: false
        });
        overlayMats.set(hex, mat);
        shared.add(mat);
        return mat;
    }

    // terrainAt из three-layer навсегда кэширует 0, пока DEM-тайл не загружен,
    // поэтому высоту берём напрямую и помечаем сцену как неустоявшуюся.
    function elevNode(i, j, cellLng, cellLat) {
        const key = i + ":" + j;
        const hit = elevCache.get(key);
        if (hit !== undefined) return hit;
        let te = null;
        try {
            te = mapRef.queryTerrainElevation([i * cellLng, j * cellLat]);
        } catch (e) { /* тайл ещё грузится */ }
        if (typeof te !== "number" || !isFinite(te)) return null;
        if (elevCache.size > ELEV_CACHE_MAX) elevCache.clear();
        elevCache.set(key, te);
        return te;
    }

    function groundAt(lng, lat) {
        if (!mapRef || !mapRef.getTerrain || !mapRef.getTerrain()) return 0;
        const cellLat = ELEV_CELL_M / M_PER_DEG_LAT;
        const cellLng = ELEV_CELL_M / (M_PER_DEG_LAT * (Math.cos(lat * DEG) || 1e-6));
        const fx = lng / cellLng;
        const fy = lat / cellLat;
        const i = Math.floor(fx);
        const j = Math.floor(fy);
        const a = elevNode(i, j, cellLng, cellLat);
        const b = elevNode(i + 1, j, cellLng, cellLat);
        const c = elevNode(i, j + 1, cellLng, cellLat);
        const d = elevNode(i + 1, j + 1, cellLng, cellLat);
        if (a == null || b == null || c == null || d == null) return null;
        const tx = fx - i;
        const ty = fy - j;
        return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
    }

    function localAt(lng, lat, alt) {
        const T = three();
        const ground = groundAt(lng, lat);
        if (ground == null) {
            unsettled = true;
            return T.geoToLocal(lng, lat, alt || 0);
        }
        return T.mercatorToLocal(lng, lat, ground + (alt || 0));
    }

    function triDistToOrigin(a, b, c) {
        const s1 = a.x * b.y - a.y * b.x;
        const s2 = b.x * c.y - b.y * c.x;
        const s3 = c.x * a.y - c.y * a.x;
        if ((s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0)) return 0;
        return Math.min(segDistToOrigin(a, b), segDistToOrigin(b, c), segDistToOrigin(c, a));
    }

    function segDistToOrigin(a, b) {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len2 = dx * dx + dy * dy || 1e-9;
        const t = Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / len2));
        return Math.hypot(a.x + dx * t, a.y + dy * t);
    }

    // Полигоны режутся на треугольники ~DRAPE_STEP_M и ложатся на рельеф
    // повершинно; всё дальше NEAR_RADIUS_M от игрока отбрасывается.
    function drapeGeometry(polys, alt) {
        const THREE = t3();
        if (!THREE || lastLng == null || !polys.length) return null;
        const kx = M_PER_DEG_LAT * (Math.cos(lastLat * DEG) || 1e-6);
        const ky = M_PER_DEG_LAT;
        const toM = (c) => new THREE.Vector2((c[0] - lastLng) * kx, (c[1] - lastLat) * ky);
        const step2 = DRAPE_STEP_M * DRAPE_STEP_M;
        const tris = [];
        for (let p = 0; p < polys.length && tris.length < DRAPE_MAX_TRIS * 3; p++) {
            const outer = polys[p].outer;
            if (!outer || outer.length < 3) continue;
            const contour = outer.map(toM);
            const holes = (polys[p].holes || []).filter((h) => h && h.length >= 3).map((h) => h.map(toM));
            let faces;
            try {
                faces = THREE.ShapeUtils.triangulateShape(contour, holes);
            } catch (e) { continue; }
            const verts = contour.concat.apply(contour, holes);
            const stack = [];
            for (let f = 0; f < faces.length; f++) {
                stack.push([verts[faces[f][0]], verts[faces[f][1]], verts[faces[f][2]]]);
            }
            while (stack.length && tris.length < DRAPE_MAX_TRIS * 3) {
                const t = stack.pop();
                const a = t[0], b = t[1], c = t[2];
                if (!a || !b || !c) continue;
                if (triDistToOrigin(a, b, c) > NEAR_RADIUS_M) continue;
                const ab = a.distanceToSquared(b);
                const bc = b.distanceToSquared(c);
                const ca = c.distanceToSquared(a);
                const longest = Math.max(ab, bc, ca);
                if (longest > step2) {
                    if (longest === ab) {
                        const m = new THREE.Vector2((a.x + b.x) / 2, (a.y + b.y) / 2);
                        stack.push([a, m, c], [m, b, c]);
                    } else if (longest === bc) {
                        const m = new THREE.Vector2((b.x + c.x) / 2, (b.y + c.y) / 2);
                        stack.push([a, b, m], [a, m, c]);
                    } else {
                        const m = new THREE.Vector2((c.x + a.x) / 2, (c.y + a.y) / 2);
                        stack.push([a, b, m], [m, b, c]);
                    }
                    continue;
                }
                tris.push(a, b, c);
            }
        }
        if (!tris.length) return null;
        const pos = new Float32Array(tris.length * 3);
        const cache = new Map();
        for (let i = 0; i < tris.length; i++) {
            const v = tris[i];
            const key = v.x.toFixed(2) + ":" + v.y.toFixed(2);
            let q = cache.get(key);
            if (!q) {
                q = localAt(lastLng + v.x / kx, lastLat + v.y / ky, alt);
                cache.set(key, q);
            }
            pos[i * 3] = q.x;
            pos[i * 3 + 1] = q.y;
            pos[i * 3 + 2] = q.z;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
        geo.computeBoundingSphere();
        return geo;
    }

    function ensureTreeMat() {
        const T = t3();
        if (treeMat || !T) return treeMat;
        const tex = new T.TextureLoader().load("clime/t_teee6.png");
        if (T.SRGBColorSpace) tex.colorSpace = T.SRGBColorSpace;
        treeMat = new T.MeshBasicMaterial({
            map: tex,
            transparent: false,
            alphaTest: 0.42,
            side: T.FrontSide,
            depthWrite: true
        });
        shared.add(treeMat);
        shared.add(tex);
        return treeMat;
    }

    function ensureGrassBits() {
        const T = t3();
        if (!T) return;
        if (!grassGeom) {
            const a = new T.PlaneGeometry(0.85, 1.15);
            a.translate(0, 0.58, 0);
            a.rotateX(Math.PI / 2);
            const b = new T.PlaneGeometry(0.85, 1.15);
            b.translate(0, 0.58, 0);
            b.rotateX(Math.PI / 2);
            b.rotateZ(Math.PI / 2);
            grassGeom = mergeGeoms([a, b]);
            a.dispose();
            b.dispose();
            shared.add(grassGeom);
        }
        if (!grassMat) {
            const c = document.createElement("canvas");
            c.width = 64;
            c.height = 128;
            const g = c.getContext("2d");
            g.clearRect(0, 0, 64, 128);
            for (let i = 0; i < 8; i++) {
                const x = 8 + i * 7;
                g.strokeStyle = i % 2 ? "#2f7a32" : "#8ed45a";
                g.lineWidth = 2.2;
                g.beginPath();
                g.moveTo(x, 124);
                g.quadraticCurveTo(x + (i - 3.5) * 2.2, 70, x + (i - 3.5) * 3.4, 10);
                g.stroke();
            }
            const tex = new T.CanvasTexture(c);
            tex.needsUpdate = true;
            grassMat = new T.MeshBasicMaterial({
                map: tex,
                transparent: true,
                alphaTest: 0.25,
                side: T.DoubleSide,
                depthWrite: true
            });
            shared.add(grassMat);
            shared.add(tex);
        }
    }

    function ensureTreeGeom() {
        const T = t3();
        if (treeGeom || !T) return treeGeom;
        treeGeom = new T.PlaneGeometry(1, 1);
        treeGeom.translate(0, 0.5, 0);
        shared.add(treeGeom);
        return treeGeom;
    }

    function ensurePinGeoms() {
        const T = t3();
        if (!T || pinGeom) return;
        pinGeom = new T.CylinderGeometry(0.22, 0.32, 4.2, 6);
        pinGeom.rotateX(Math.PI / 2);
        pinGeom.translate(0, 0, 2.1);
        pinHeadGeom = new T.SphereGeometry(0.55, 8, 6);
        pinHeadGeom.translate(0, 0, 4.5);
        shared.add(pinGeom);
        shared.add(pinHeadGeom);
    }

    function mergeGeoms(geoms) {
        const T = t3();
        let vc = 0;
        let ic = 0;
        for (let i = 0; i < geoms.length; i++) {
            vc += geoms[i].getAttribute("position").count;
            const idx = geoms[i].getIndex();
            ic += idx ? idx.count : geoms[i].getAttribute("position").count;
        }
        const pos = new Float32Array(vc * 3);
        const uv = new Float32Array(vc * 2);
        const index = new Uint32Array(ic);
        let vo = 0;
        let io = 0;
        for (let g = 0; g < geoms.length; g++) {
            const pa = geoms[g].getAttribute("position");
            const ua = geoms[g].getAttribute("uv");
            const idx = geoms[g].getIndex();
            for (let i = 0; i < pa.count; i++) {
                pos[(vo + i) * 3] = pa.getX(i);
                pos[(vo + i) * 3 + 1] = pa.getY(i);
                pos[(vo + i) * 3 + 2] = pa.getZ(i);
                if (ua) {
                    uv[(vo + i) * 2] = ua.getX(i);
                    uv[(vo + i) * 2 + 1] = ua.getY(i);
                }
            }
            if (idx) {
                for (let i = 0; i < idx.count; i++) index[io + i] = idx.getX(i) + vo;
                io += idx.count;
            } else {
                for (let i = 0; i < pa.count; i++) index[io + i] = vo + i;
                io += pa.count;
            }
            vo += pa.count;
        }
        const geo = new T.BufferGeometry();
        geo.setAttribute("position", new T.BufferAttribute(pos, 3));
        geo.setAttribute("uv", new T.BufferAttribute(uv, 2));
        geo.setIndex(new T.BufferAttribute(index, 1));
        return geo;
    }

    function labelTexture(text) {
        const T = t3();
        const c = document.createElement("canvas");
        c.width = 256;
        c.height = 64;
        const g = c.getContext("2d");
        g.clearRect(0, 0, 256, 64);
        g.fillStyle = "rgba(12, 16, 18, 0.72)";
        roundRect(g, 4, 10, 248, 44, 10);
        g.fill();
        g.fillStyle = "#f4f7f2";
        g.font = "600 22px sans-serif";
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.fillText(text, 128, 32);
        const tex = new T.CanvasTexture(c);
        tex.needsUpdate = true;
        return tex;
    }

    function roundRect(g, x, y, w, h, r) {
        g.beginPath();
        g.moveTo(x + r, y);
        g.arcTo(x + w, y, x + w, y + h, r);
        g.arcTo(x + w, y + h, x, y + h, r);
        g.arcTo(x, y + h, x, y, r);
        g.arcTo(x, y, x + w, y, r);
        g.closePath();
    }

    function addMesh(mesh, face, isTree) {
        if (!mesh || !group) return;
        group.add(mesh);
        (isTree ? treeDynamic : dynamic).push(mesh);
        if (face) billboards.push(mesh);
    }

    function anchor(obj, lng, lat, alt, isTree) {
        anchors.push({ obj: obj, lng: lng, lat: lat, alt: alt || 0, tree: !!isTree });
    }

    function resnapAnchors() {
        for (let i = 0; i < anchors.length; i++) {
            const a = anchors[i];
            const p = localAt(a.lng, a.lat, a.alt);
            a.obj.position.z = p.z;
        }
    }

    function clearDynamic(isTree) {
        const list = isTree ? treeDynamic : dynamic;
        const gone = new Set(list);
        billboards = billboards.filter((b) => !gone.has(b));
        anchors = anchors.filter((a) => a.tree !== !!isTree);
        for (let i = 0; i < list.length; i++) {
            const obj = list[i];
            if (group) group.remove(obj);
            obj.traverse((n) => {
                if (n.geometry && !shared.has(n.geometry)) n.geometry.dispose();
                if (n.material && !shared.has(n.material)) {
                    const mats = Array.isArray(n.material) ? n.material : [n.material];
                    for (let m = 0; m < mats.length; m++) {
                        if (mats[m].map && !shared.has(mats[m].map)) mats[m].map.dispose();
                        if (!shared.has(mats[m])) mats[m].dispose();
                    }
                }
            });
        }
        if (isTree) treeDynamic = [];
        else dynamic = [];
    }

    function ensureGroup() {
        const T = three();
        const THREE = t3();
        if (!T || !THREE) return null;
        if (!group) {
            group = new THREE.Group();
            group.name = "geowalk-realworld";
        }
        const scene = T.getScene();
        if (scene) {
            if (group.parent !== scene) T.add(group);
        } else if (!group.parent) {
            T.add(group);
        }
        return group;
    }

    function solidMat(hex) {
        const T = t3();
        const mat = new T.MeshBasicMaterial({ color: hex });
        shared.add(mat);
        return mat;
    }

    function upCylinder(r0, r1, h, seg) {
        const T = t3();
        const g = new T.CylinderGeometry(r0, r1, h, seg);
        g.rotateX(Math.PI / 2);
        g.translate(0, 0, h / 2);
        shared.add(g);
        return g;
    }

    function ensureCityKit() {
        const T = t3();
        if (cityKit || !T) return cityKit;
        const bench = new T.BoxGeometry(1.7, 0.5, 0.42);
        bench.translate(0, 0, 0.28);
        const fountain = upCylinder(1.05, 1.2, 0.65, 8);
        const rock = new T.IcosahedronGeometry(1, 0);
        const memorial = new T.BoxGeometry(0.55, 0.55, 2.2);
        memorial.translate(0, 0, 1.1);
        const play = new T.BoxGeometry(3.4, 2.4, 0.22);
        play.translate(0, 0, 0.16);
        const roof = new T.BoxGeometry(2.6, 1.15, 0.1);
        roof.translate(0, 0, 3.05);
        shared.add(bench);
        shared.add(rock);
        shared.add(memorial);
        shared.add(play);
        shared.add(roof);
        cityKit = {
            lampPole: upCylinder(0.07, 0.1, 5.2, 5),
            lampHead: (function () {
                const g = new T.SphereGeometry(0.24, 6, 5);
                g.translate(0, 0, 5.35);
                shared.add(g);
                return g;
            })(),
            lampMat: solidMat(0xb7b3a8),
            lampHeadMat: solidMat(0xe7d7a2),
            bench: bench,
            benchMat: solidMat(0x6d4e34),
            fountain: fountain,
            fountainMat: solidMat(0x8eb8c4),
            rock: rock,
            rockMat: solidMat(0x8a8478),
            memorial: memorial,
            memorialMat: solidMat(0xd5cfc3),
            play: play,
            playMat: overlayMat(0x3f8a48),
            busPole: upCylinder(0.08, 0.08, 3.1, 5),
            busRoof: roof,
            busMat: solidMat(0x4d6f86)
        };
        return cityKit;
    }

    function ensureBushMat() {
        const T = t3();
        if (bushMat || !T) return bushMat;
        ensureGrassBits();
        const map = grassMat && grassMat.map;
        bushMat = new T.MeshBasicMaterial({
            map: map || null,
            color: 0x2c6a34,
            transparent: true,
            alphaTest: 0.28,
            side: T.DoubleSide,
            depthWrite: true
        });
        shared.add(bushMat);
        return bushMat;
    }

    function placeTree(lng, lat, alt, size, mat) {
        const THREE = t3();
        const p = localAt(lng, lat, alt);
        const mesh = new THREE.Mesh(ensureTreeGeom(), mat);
        mesh.rotation.x = Math.PI / 2;
        mesh.scale.set(size, size, 1);
        const holder = new THREE.Group();
        holder.add(mesh);
        holder.position.set(p.x, p.y, p.z);
        addMesh(holder, true, true);
        anchor(holder, lng, lat, alt, true);
        return holder;
    }

    function refreshSnapshot(lng, lat) {
        grassPolys = [];
        poiPoints = [];
        pitchPads = [];
        houseNums = [];

        function takeGrass(features, maxPolys) {
            for (let i = 0; i < features.length && grassPolys.length < maxPolys; i++) {
                const props = features[i].properties || {};
                if (props.class && props.class !== "grass" && props.class !== "wood") continue;
                const polys = polysOf(features[i].geometry);
                for (let p = 0; p < polys.length && grassPolys.length < maxPolys; p++) {
                    const ring = polys[p][0];
                    if (!ring || ring.length < 3) continue;
                    const box = ringBBox(ring);
                    if (!bboxHits(box, lng, lat, NEAR_RADIUS_M)) continue;
                    const holes = [];
                    for (let h = 1; h < polys[p].length; h++) holes.push(thinRing(polys[p][h], 40));
                    grassPolys.push({ outer: thinRing(ring, 140), holes: holes, wood: props.class === "wood" });
                }
            }
        }
        const grassFeats = dedupe(queryLayer("landcover")).filter((f) => {
            const c = f.properties && f.properties.class;
            return c === "grass" || c === "wood";
        });
        takeGrass(grassFeats, 18);
        const parks = dedupe(queryLayer("park"));
        for (let i = 0; i < parks.length && grassPolys.length < 26; i++) {
            const polys = polysOf(parks[i].geometry);
            for (let p = 0; p < polys.length && grassPolys.length < 26; p++) {
                const ring = polys[p][0];
                if (!ring) continue;
                const box = ringBBox(ring);
                if (!bboxHits(box, lng, lat, NEAR_RADIUS_M)) continue;
                grassPolys.push({ outer: thinRing(ring, 140), holes: [], wood: false });
            }
        }

        const land = dedupe(queryLayer("landuse"));
        for (let i = 0; i < land.length && pitchPads.length < 12; i++) {
            const props = land[i].properties || {};
            if (props.class !== "pitch") continue;
            const polys = polysOf(land[i].geometry);
            for (let p = 0; p < polys.length && pitchPads.length < 12; p++) {
                const ring = thinRing(polys[p][0], 48);
                if (!ring) continue;
                const box = ringBBox(ring);
                if (!bboxHits(box, lng, lat, NEAR_RADIUS_M)) continue;
                pitchPads.push({ ring: ring, color: 0x3e7a45 });
            }
        }

        const pois = dedupe(queryLayer("poi"));
        const ranked = [];
        for (let i = 0; i < pois.length; i++) {
            const g = pois[i].geometry;
            if (!g || (g.type !== "Point" && g.type !== "MultiPoint")) continue;
            const c = g.type === "Point" ? g.coordinates : g.coordinates[0];
            if (!c) continue;
            const d = distM(lng, lat, c[0], c[1]);
            if (d > NEAR_RADIUS_M) continue;
            const props = pois[i].properties || {};
            ranked.push({
                lng: c[0],
                lat: c[1],
                d: d,
                cls: props.class || "",
                sub: props.subclass || "",
                name: featName(props),
                rank: props.rank != null ? +props.rank : 50
            });
        }
        ranked.sort((a, b) => a.d - b.d);
        const limit = ranked.slice(0, 42);
        for (let i = 0; i < limit.length; i++) poiPoints.push(limit[i]);

        const nums = dedupe(queryLayer("housenumber"));
        const near = [];
        for (let i = 0; i < nums.length; i++) {
            const g = nums[i].geometry;
            if (!g || g.type !== "Point") continue;
            const text = nums[i].properties && nums[i].properties.housenumber;
            if (!text) continue;
            const d = distM(lng, lat, g.coordinates[0], g.coordinates[1]);
            if (d > NEAR_RADIUS_M) continue;
            near.push({ lng: g.coordinates[0], lat: g.coordinates[1], text: String(text).slice(0, 8), d: d });
        }
        near.sort((a, b) => a.d - b.d);
        houseNums = near.slice(0, 20);
    }

    const FUR_VERT = [
        "varying vec2 vCell;",
        "void main() {",
        "  vCell = position.xy;",
        "  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);",
        "}"
    ].join("\n");

    const FUR_FRAG = [
        "uniform float uLayer;",
        "varying vec2 vCell;",
        "float hash(vec2 c) {",
        "  return fract(sin(dot(c, vec2(127.1, 311.7))) * 43758.5453);",
        "}",
        "float vnoise(vec2 p) {",
        "  vec2 i = floor(p);",
        "  vec2 f = fract(p);",
        "  f = f * f * (3.0 - 2.0 * f);",
        "  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),",
        "             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);",
        "}",
        "void main() {",
        "  vec2 px = floor(vCell * 2.5);",
        "  float strand = hash(px);",
        "  float clump = vnoise(px * 0.18);",
        "  if (hash(px + 5.3) > 0.42 || clump < 0.28) discard;",
        "  float tall = floor(strand * (0.55 + clump * 0.75) * 4.0) / 4.0;",
        "  if (tall < uLayer) discard;",
        "  float band = floor(uLayer * 3.0 + 0.5) / 3.0;",
        "  vec3 root = vec3(0.20, 0.38, 0.16);",
        "  vec3 tip = vec3(0.56, 0.76, 0.36);",
        "  vec3 col = mix(root, tip, band);",
        "  if (clump > 0.72) col = mix(col, vec3(0.70, 0.74, 0.40), 0.35);",
        "  gl_FragColor = vec4(col, 0.9);",
        "}"
    ].join("\n");

    function ensureFurMats() {
        const T = t3();
        if (!T || furMats.length) return furMats;
        for (let i = 0; i < FUR_LAYERS; i++) {
            const mat = new T.ShaderMaterial({
                transparent: true,
                depthWrite: false,
                side: T.DoubleSide,
                uniforms: {
                    uLayer: { value: i / (FUR_LAYERS - 1) * 0.92 }
                },
                vertexShader: FUR_VERT,
                fragmentShader: FUR_FRAG
            });
            shared.add(mat);
            furMats.push(mat);
        }
        return furMats;
    }

    function buildParkFur() {
        const THREE = t3();
        if (!THREE) return;
        const base = drapeGeometry(grassPolys.filter((p) => !p.wood), 0);
        if (!base) return;
        const mats = ensureFurMats();
        for (let i = 0; i < mats.length; i++) {
            const mesh = new THREE.Mesh(base, mats[i]);
            mesh.position.z = FUR_BASE_M + (i / (mats.length - 1)) * FUR_HEIGHT_M;
            mesh.renderOrder = 5 + i;
            addMesh(mesh, false);
        }
    }

    function scatterGrass(lng, lat, maxCount) {
        const out = [];
        const cos = Math.cos(lat * DEG) || 1e-6;
        for (let i = 0; i < grassPolys.length && out.length < maxCount; i++) {
            const poly = grassPolys[i];
            if (!poly.wood) continue;
            const box = ringBBox(poly.outer);
            const step = poly.wood ? 16 : 6.5;
            const dLng = step / (M_PER_DEG_LAT * cos);
            const dLat = step / M_PER_DEG_LAT;
            const lng0 = Math.max(box.minx, lng - NEAR_RADIUS_M / (M_PER_DEG_LAT * cos));
            const lng1 = Math.min(box.maxx, lng + NEAR_RADIUS_M / (M_PER_DEG_LAT * cos));
            const lat0 = Math.max(box.miny, lat - NEAR_RADIUS_M / M_PER_DEG_LAT);
            const lat1 = Math.min(box.maxy, lat + NEAR_RADIUS_M / M_PER_DEG_LAT);
            let n = i * 17;
            for (let y = lat0; y <= lat1 && out.length < maxCount; y += dLat) {
                for (let x = lng0; x <= lng1 && out.length < maxCount; x += dLng) {
                    n += 1;
                    const jx = x + (hash01(n) - 0.5) * dLng * 0.8;
                    const jy = y + (hash01(n + 3) - 0.5) * dLat * 0.8;
                    if (distM(lng, lat, jx, jy) > NEAR_RADIUS_M) continue;
                    if (!pointInRing(jx, jy, poly.outer)) continue;
                    let inHole = false;
                    for (let h = 0; h < poly.holes.length; h++) {
                        if (pointInRing(jx, jy, poly.holes[h])) { inHole = true; break; }
                    }
                    if (inHole) continue;
                    if (poly.wood && hash01(n + 9) > 0.35) continue;
                    out.push([jx, jy, poly.wood ? 1 : 0]);
                }
            }
        }
        return out;
    }

    function rebuildMeshes() {
        rebuildNear();
        rebuildTrees();
    }

    function addOverlay(rings, hex) {
        const THREE = t3();
        const geo = drapeGeometry(rings.map((r) => ({ outer: r, holes: [] })), 0.2);
        if (!geo) return;
        const mesh = new THREE.Mesh(geo, overlayMat(hex));
        mesh.renderOrder = 3;
        addMesh(mesh, false);
    }

    function rebuildNear() {
        const T = three();
        const THREE = t3();
        if (!T || !THREE || !T.isReady() || lastLng == null) return;
        ensureGroup();
        if (group) group.position.set(0, 0, 0);
        clearDynamic(false);
        unsettled = false;

        addOverlay(pitchPads.map((p) => p.ring), 0x3e7a45);
        addOverlay(parkingRings.filter((r) => bboxHits(ringBBox(r), lastLng, lastLat, NEAR_RADIUS_M)), 0x6e6e68);

        ensureGrassBits();
        buildParkFur();
        const tufts = scatterGrass(lastLng, lastLat, 520);
        if (tufts.length && grassGeom && grassMat) {
            const mesh = new THREE.InstancedMesh(grassGeom, grassMat, tufts.length);
            const dummy = new THREE.Object3D();
            for (let i = 0; i < tufts.length; i++) {
                const p = localAt(tufts[i][0], tufts[i][1], 0.05);
                const h = 0.75 + hash01(i + 2) * 0.9;
                dummy.position.set(p.x, p.y, p.z);
                dummy.rotation.set(0, 0, hash01(i + 5) * Math.PI);
                const s = 0.75 + hash01(i) * 0.55;
                dummy.scale.set(s, s, h);
                dummy.updateMatrix();
                mesh.setMatrixAt(i, dummy.matrix);
            }
            mesh.instanceMatrix.needsUpdate = true;
            mesh.renderOrder = 4;
            addMesh(mesh, false);
        }

        buildForestFloor();
        buildCityProps();
        buildHouseNumbers();

        ensurePinGeoms();
        let labels = 0;
        for (let i = 0; i < poiPoints.length; i++) {
            const poi = poiPoints[i];
            const p = localAt(poi.lng, poi.lat, 0.1);
            const holder = new THREE.Group();
            holder.position.set(p.x, p.y, p.z);
            anchor(holder, poi.lng, poi.lat, 0.1, false);
            const color = poiHex(poi.cls, poi.sub);
            const mat = new THREE.MeshBasicMaterial({ color: color });
            const stem = new THREE.Mesh(pinGeom, mat);
            const head = new THREE.Mesh(pinHeadGeom, mat);
            holder.add(stem);
            holder.add(head);
            if (poi.name && labels < 18 && poi.d < 140) {
                const text = poi.name.length > 22 ? poi.name.slice(0, 21) + "…" : poi.name;
                const tex = labelTexture(text);
                const lmat = new THREE.MeshBasicMaterial({
                    map: tex,
                    transparent: true,
                    depthWrite: false
                });
                const plate = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 1.8), lmat);
                plate.position.set(0, 0, 6.4);
                plate.rotation.x = Math.PI / 2;
                holder.add(plate);
                labels += 1;
            }
            addMesh(holder, true);
        }
    }

    function rebuildTrees() {
        const T = three();
        const THREE = t3();
        if (!T || !THREE || !T.isReady() || lastLng == null) return;
        ensureGroup();
        clearDynamic(true);
        treeLng = lastLng;
        treeLat = lastLat;
        ensureTreeMat();
        ensureTreeGeom();
        const allTrees = treePoints.concat(treeRowPoints(120));
        for (let i = 0; i < allTrees.length; i++) {
            const tr = allTrees[i];
            if (distM(lastLng, lastLat, tr.lng, tr.lat) > TREE_RADIUS_M) continue;
            const hsh = hash01(tr.lat * 1000 + tr.lng);
            const size = tr.shrub ? (2.4 + hsh * 1.8) : (7 + hsh * 7);
            placeTree(tr.lng, tr.lat, 0, size, treeMat);
        }
    }

    async function loadTrees(lng, lat) {
        if (treeFlight || performance.now() < osmRetryAt) return;
        if (osmLoaded && distM(osmLoaded.lng, osmLoaded.lat, lng, lat) < OSM_RELOAD_M) return;
        treeFlight = true;
        const token = ++treeToken;
        const a = "(around:" + OSM_QUERY_M + "," + lat + "," + lng + ")";
        const q = "[out:json][timeout:60];(" +
            "node[\"natural\"~\"^(tree|shrub|rock|stone)$\"]" + a + ";" +
            "node[\"highway\"~\"^(street_lamp|bus_stop)$\"]" + a + ";" +
            "node[\"public_transport\"=\"platform\"]" + a + ";" +
            "node[\"amenity\"~\"^(bench|fountain)$\"]" + a + ";" +
            "node[\"historic\"~\"^(memorial|monument)$\"]" + a + ";" +
            "node[\"leisure\"=\"playground\"]" + a + ";" +
            "way[\"natural\"=\"tree_row\"]" + a + ";" +
            "way[\"amenity\"=\"parking\"][\"parking\"!~\"underground|multi-storey\"]" + a + ";" +
            ");out geom 900;";
        const urls = [
            "https://overpass-api.de/api/interpreter?data=" + encodeURIComponent(q),
            "https://overpass.kumi.systems/api/interpreter?data=" + encodeURIComponent(q)
        ];
        let data = null;
        for (let i = 0; i < urls.length; i++) {
            try {
                const resp = await fetch(urls[i]);
                if (!resp.ok) continue;
                data = await resp.json();
                break;
            } catch (e) { /* следующий инстанс */ }
        }
        treeFlight = false;
        if (token !== treeToken) return;
        if (!data || !data.elements) {
            osmRetryAt = performance.now() + 20000;
            if (!warnedOverpass) {
                warnedOverpass = true;
                console.warn("Realworld: деревья OSM сейчас недоступны");
            }
            return;
        }
        osmLoaded = { lng: lng, lat: lat };
        const elDist = (el) => el.lat == null ? 0 : distM(lng, lat, el.lon, el.lat);
        data.elements.sort((x, y) => elDist(x) - elDist(y));
        const pts = [];
        const props = [];
        const rows = [];
        const parks = [];
        const count = {};
        const take = (kind) => {
            count[kind] = (count[kind] || 0) + 1;
            return count[kind] <= (OSM_CAP[kind] || 20);
        };
        for (let i = 0; i < data.elements.length; i++) {
            const el = data.elements[i];
            const tags = el.tags || {};
            if (el.type === "way") {
                const geom = (el.geometry || []).map((g) => [g.lon, g.lat]);
                if (geom.length < 2) continue;
                if (tags.natural === "tree_row" && rows.length < 24) rows.push(geom);
                else if (tags.amenity === "parking" && geom.length >= 4 && parks.length < 16) parks.push(geom);
                continue;
            }
            if (el.type !== "node" || el.lat == null || el.lon == null) continue;
            const kind = osmKind(tags);
            if (!kind || !take(kind)) continue;
            if (kind === "tree" || kind === "shrub") {
                pts.push({ lng: el.lon, lat: el.lat, shrub: kind === "shrub" });
            } else {
                props.push({ kind: kind, lng: el.lon, lat: el.lat });
            }
        }
        treePoints = pts;
        cityProps = props;
        treeRows = rows;
        parkingRings = parks;
        rebuildMeshes();
    }

    function osmKind(tags) {
        if (tags.natural === "tree") return "tree";
        if (tags.natural === "shrub") return "shrub";
        if (tags.natural === "rock" || tags.natural === "stone") return "rock";
        if (tags.highway === "street_lamp") return "lamp";
        if (tags.highway === "bus_stop" || tags.public_transport === "platform") return "bus";
        if (tags.amenity === "bench") return "bench";
        if (tags.amenity === "fountain") return "fountain";
        if (tags.historic === "memorial" || tags.historic === "monument") return "memorial";
        if (tags.leisure === "playground") return "play";
        return "";
    }

    function treeRowPoints(maxCount) {
        const out = [];
        for (let r = 0; r < treeRows.length && out.length < maxCount; r++) {
            const row = treeRows[r];
            for (let i = 0; i < row.length - 1 && out.length < maxCount; i++) {
                const a = row[i];
                const b = row[i + 1];
                const len = distM(a[0], a[1], b[0], b[1]);
                const n = Math.max(1, Math.floor(len / 9));
                for (let k = 0; k < n && out.length < maxCount; k++) {
                    const t = k / n;
                    out.push({ lng: a[0] + (b[0] - a[0]) * t, lat: a[1] + (b[1] - a[1]) * t, shrub: false });
                }
            }
        }
        return out;
    }

    function instanced(geom, mat, items, place) {
        const THREE = t3();
        if (!items.length) return;
        const mesh = new THREE.InstancedMesh(geom, mat, items.length);
        const dummy = new THREE.Object3D();
        for (let i = 0; i < items.length; i++) {
            dummy.position.set(0, 0, 0);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1, 1, 1);
            place(dummy, items[i], i);
            dummy.updateMatrix();
            mesh.setMatrixAt(i, dummy.matrix);
        }
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere && mesh.computeBoundingSphere();
        mesh.frustumCulled = false;
        addMesh(mesh, false);
    }

    function buildCityProps() {
        const T = three();
        const kit = ensureCityKit();
        if (!T || !kit) return;
        const byKind = {};
        for (let i = 0; i < cityProps.length; i++) {
            const p = cityProps[i];
            if (distM(lastLng, lastLat, p.lng, p.lat) > NEAR_RADIUS_M) continue;
            (byKind[p.kind] = byKind[p.kind] || []).push(p);
        }
        const at = (d, p, alt) => {
            const q = localAt(p.lng, p.lat, alt || 0);
            d.position.set(q.x, q.y, q.z);
        };
        const lamps = byKind.lamp || [];
        instanced(kit.lampPole, kit.lampMat, lamps, (d, p) => at(d, p));
        instanced(kit.lampHead, kit.lampHeadMat, lamps, (d, p) => at(d, p));
        instanced(kit.bench, kit.benchMat, byKind.bench || [], (d, p, i) => {
            at(d, p);
            d.rotation.z = hash01(i + p.lat * 9e3) * Math.PI;
        });
        instanced(kit.fountain, kit.fountainMat, byKind.fountain || [], (d, p) => at(d, p));
        instanced(kit.memorial, kit.memorialMat, byKind.memorial || [], (d, p) => at(d, p));
        instanced(kit.play, kit.playMat, byKind.play || [], (d, p, i) => {
            at(d, p);
            d.rotation.z = hash01(i + 4) * Math.PI;
        });
        const bus = byKind.bus || [];
        instanced(kit.busPole, kit.busMat, bus, (d, p) => at(d, p));
        instanced(kit.busRoof, kit.busMat, bus, (d, p, i) => {
            at(d, p);
            d.rotation.z = hash01(i + 11) * Math.PI;
        });
        instanced(kit.rock, kit.rockMat, byKind.rock || [], (d, p, i) => {
            at(d, p, 0.3);
            const s = 0.7 + hash01(i + 21) * 1.4;
            d.scale.set(s * 1.2, s, s * 0.7);
            d.rotation.set(hash01(i) * 2, hash01(i + 1) * 2, hash01(i + 2) * 6);
        });
    }

    function buildForestFloor() {
        const T = three();
        const kit = ensureCityKit();
        const bush = ensureBushMat();
        if (!T || !kit || !bush || !grassGeom) return;
        const bushes = [];
        const rocks = [];
        for (let i = 0; i < grassPolys.length; i++) {
            const poly = grassPolys[i];
            if (!poly.wood) continue;
            const box = ringBBox(poly.outer);
            for (let k = 0; k < 220 && bushes.length < 260; k++) {
                const seed = i * 977 + k;
                const x = box.minx + (box.maxx - box.minx) * hash01(seed);
                const y = box.miny + (box.maxy - box.miny) * hash01(seed + 7);
                if (distM(lastLng, lastLat, x, y) > NEAR_RADIUS_M) continue;
                if (!pointInRing(x, y, poly.outer)) continue;
                if (hash01(seed + 13) < 0.12) rocks.push([x, y]);
                else bushes.push([x, y]);
            }
        }
        instanced(grassGeom, bush, bushes, (d, p, i) => {
            const q = localAt(p[0], p[1], 0);
            d.position.set(q.x, q.y, q.z);
            const s = 1.6 + hash01(i + 31) * 1.8;
            d.scale.set(s, s, s * 0.9);
            d.rotation.z = hash01(i + 3) * Math.PI;
        });
        instanced(kit.rock, kit.rockMat, rocks, (d, p, i) => {
            const q = localAt(p[0], p[1], 0.2);
            d.position.set(q.x, q.y, q.z);
            const s = 0.5 + hash01(i + 41) * 1.1;
            d.scale.set(s * 1.3, s, s * 0.6);
            d.rotation.set(hash01(i) * 2, hash01(i + 1) * 2, hash01(i + 2) * 6);
        });
    }

    function buildHouseNumbers() {
        const THREE = t3();
        for (let i = 0; i < houseNums.length; i++) {
            const h = houseNums[i];
            const tex = labelTexture(h.text);
            const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
            const plate = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.6), mat);
            plate.rotation.x = Math.PI / 2;
            plate.position.set(0, 0, 3.2);
            const holder = new THREE.Group();
            const p = localAt(h.lng, h.lat, 0);
            holder.position.set(p.x, p.y, p.z);
            holder.add(plate);
            addMesh(holder, true);
            anchor(holder, h.lng, h.lat, 0, false);
        }
    }

    function applyBasemap(map) {
        if (!map || !map.getLayer) return;
        if (map.getLayer("building-3d")) {
            try {
                map.setPaintProperty("building-3d", "fill-extrusion-height", [
                    "case",
                    [">", ["to-number", ["coalesce", ["get", "render_height"], 0]], 1.2],
                    ["to-number", ["coalesce", ["get", "render_height"], 0]],
                    12
                ]);
                map.setPaintProperty("building-3d", "fill-extrusion-vertical-gradient", true);
            } catch (e) { /* стиль без extrusion */ }
        }
        if (map.getLayer("landcover_grass")) {
            try {
                map.setPaintProperty("landcover_grass", "fill-opacity", 0.78);
            } catch (e) { /* нет слоя */ }
        }
    }

    function faceBillboards() {
        if (!billboards.length) return;
        const cam = cameraLocal();
        if (!cam) return;
        for (let i = 0; i < billboards.length; i++) {
            const obj = billboards[i];
            const dx = cam.x - obj.position.x;
            const dy = cam.y - obj.position.y;
            if (dx * dx + dy * dy < 0.16) continue;
            obj.rotation.z = Math.atan2(dx, -dy);
        }
    }

    function hookOrigin() {
        const T = three();
        if (!T || originHooked || !T.onOriginShift) return;
        originHooked = true;
        T.onOriginShift(() => {
            if (group) group.position.set(0, 0, 0);
            rebuildMeshes();
        });
    }

    function onMapData(e) {
        if (!e || !e.tile || e.dataType !== "source" || !mapRef.getTerrain) return;
        const terrain = mapRef.getTerrain();
        if (!terrain || e.sourceId !== terrain.source) return;
        elevCache.clear();
        unsettled = true;
        settleTries = 0;
    }

    window.GeowalkRealworld = {
        setup(map) {
            if (mapRef && mapRef !== map && mapRef.off) mapRef.off("data", onMapData);
            mapRef = map || mapRef;
            if (mapRef && mapRef.on) {
                mapRef.off("data", onMapData);
                mapRef.on("data", onMapData);
            }
            hookOrigin();
            ensureGroup();
            applyBasemap(mapRef);
            lastLng = null;
            lastLat = null;
            treePoints = [];
            cityProps = [];
            treeRows = [];
            parkingRings = [];
            osmLoaded = null;
            osmRetryAt = 0;
            elevCache.clear();
            treeLng = null;
            treeLat = null;
            treeFlight = false;
            treeToken++;
        },
        tick(state) {
            const s = state || {};
            const T = three();
            if (!mapRef || !T || !T.isReady() || s.lng == null || s.lat == null) return false;
            ensureGroup();
            const moved = lastLng == null || distM(lastLng, lastLat, s.lng, s.lat) > REBUILD_MOVE_M;
            if (moved) {
                lastLng = s.lng;
                lastLat = s.lat;
                settleTries = 0;
                refreshSnapshot(s.lng, s.lat);
                rebuildNear();
                if (treeLng == null || distM(treeLng, treeLat, s.lng, s.lat) > TREE_REBUILD_MOVE_M) rebuildTrees();
                loadTrees(s.lng, s.lat);
            }
            resnapClock += s.dt || 0;
            if (resnapClock >= RESNAP_EVERY_S) {
                resnapClock = 0;
                resnapAnchors();
                if (unsettled && settleTries < 8) {
                    settleTries += 1;
                    refreshSnapshot(lastLng, lastLat);
                    rebuildNear();
                }
            }
            faceBillboards();
            return true;
        }
    };
})();
