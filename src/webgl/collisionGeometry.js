const { mat4, vec3 } = glMatrix

export function copyCollisionGeometry(root) {
    const position = []
    const indices = []
    const visit = (node, parent, isRoot = false) => {
        const transform = mat4.create()
        mat4.multiply(transform, parent, isRoot ? mat4.create() : node.model || mat4.create())
        const children = node.childrens && node.childrens.length ? node.childrens : node.mesh || []
        if (children.length) {
            for (const child of children) visit(child, transform)
            return
        }
        const geometry = node.geometry
        if (!geometry || !geometry.position) return
        const mode = node.type === undefined ? 4 : node.type
        if (mode !== 4 && mode !== 5 && mode !== 6) return
        const base = position.length / 3
        for (let i = 0; i < geometry.position.length; i += 3) {
            const vertex = vec3.fromValues(
                geometry.position[i], geometry.position[i + 1], geometry.position[i + 2]
            )
            vec3.transformMat4(vertex, vertex, transform)
            position.push(...vertex)
        }
        const source = geometry.indices || Array.from(
            { length: geometry.position.length / 3 }, (_, index) => index
        )
        if (mode === 4) {
            for (const index of source) indices.push(base + index)
        } else {
            for (let i = 2; i < source.length; i++) {
                if (mode === 5) {
                    indices.push(base + source[i - 2 + (i % 2)], base + source[i - 1 - (i % 2)], base + source[i])
                } else {
                    indices.push(base + source[0], base + source[i - 1], base + source[i])
                }
            }
        }
    }
    visit(root, mat4.create(), true)
    if (!indices.length) throw new TypeError('Model has no triangle geometry for collisions')
    return { position, indices }
}

export function createBoundingBoxCollisionGeometry(bbox) {
    if (!bbox?.min || !bbox?.max ||
        ![...bbox.min, ...bbox.max].every(Number.isFinite) ||
        bbox.min.some((value, axis) => value > bbox.max[axis])) {
        throw new TypeError('Model requires finite collision bounds')
    }

    const [minX, minY, minZ] = bbox.min
    const [maxX, maxY, maxZ] = bbox.max
    return {
        position: [
            minX, minY, minZ, maxX, minY, minZ,
            maxX, maxY, minZ, minX, maxY, minZ,
            minX, minY, maxZ, maxX, minY, maxZ,
            maxX, maxY, maxZ, minX, maxY, maxZ,
        ],
        indices: [
            0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7,
            0, 3, 7, 0, 7, 4, 1, 2, 6, 1, 6, 5,
            0, 1, 5, 0, 5, 4, 3, 2, 6, 3, 6, 7,
        ],
    }
}

const trees = new WeakMap()
const contexts = new WeakMap()
const components = new WeakMap()
const radii = new WeakMap()
const validated = new WeakSet()
const epsilon = 1e-8
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
]

function validateGeometry(geometry) {
    if (!geometry || !geometry.position || !geometry.indices ||
        !geometry.position.length || geometry.position.length % 3 ||
        !geometry.indices.length || geometry.indices.length % 3) {
        throw new TypeError('Model requires triangle collisionGeometry')
    }
    if (validated.has(geometry)) return
    const vertexCount = geometry.position.length / 3
    if (!Array.from(geometry.position).every(Number.isFinite) ||
        !Array.from(geometry.indices).every((index) =>
            Number.isInteger(index) && index >= 0 && index < vertexCount)) {
        throw new TypeError('Invalid collision geometry vertices or indices')
    }
    validated.add(geometry)
}

function boundsFor(triangles) {
    const min = [Infinity, Infinity, Infinity]
    const max = [-Infinity, -Infinity, -Infinity]
    for (const triangle of triangles) {
        for (const vertex of triangle) {
            for (let axis = 0; axis < 3; axis++) {
                min[axis] = Math.min(min[axis], vertex[axis])
                max[axis] = Math.max(max[axis], vertex[axis])
            }
        }
    }
    return { min, max }
}

function buildTree(triangles) {
    const bounds = boundsFor(triangles)
    if (triangles.length <= 8) return { ...bounds, triangles }
    const extent = bounds.max.map((value, axis) => value - bounds.min[axis])
    const axis = extent.indexOf(Math.max(...extent))
    triangles.sort((a, b) =>
        (a[0][axis] + a[1][axis] + a[2][axis]) -
        (b[0][axis] + b[1][axis] + b[2][axis])
    )
    const middle = Math.floor(triangles.length / 2)
    return {
        ...bounds,
        left: buildTree(triangles.slice(0, middle)),
        right: buildTree(triangles.slice(middle)),
    }
}

function componentVertices(geometry) {
    if (components.has(geometry)) return components.get(geometry)
    const count = geometry.position.length / 3
    const parents = Array.from({ length: count }, (_, index) => index)
    const find = (index) => {
        while (parents[index] !== index) {
            parents[index] = parents[parents[index]]
            index = parents[index]
        }
        return index
    }
    const join = (a, b) => { parents[find(a)] = find(b) }
    const positions = new Map()
    const welded = []
    for (let i = 0; i < count; i++) {
        const key = `${geometry.position[i * 3]},${geometry.position[i * 3 + 1]},${geometry.position[i * 3 + 2]}`
        if (positions.has(key)) {
            welded[i] = positions.get(key)
            join(i, welded[i])
        } else {
            welded[i] = i
            positions.set(key, i)
        }
    }
    for (let i = 0; i < geometry.indices.length; i += 3) {
        join(geometry.indices[i], geometry.indices[i + 1])
        join(geometry.indices[i], geometry.indices[i + 2])
    }
    const representatives = []
    const seen = new Set()
    for (const index of geometry.indices) {
        const root = find(index)
        if (!seen.has(root)) {
            seen.add(root)
            representatives.push(index)
        }
    }
    const edges = new Map()
    const triangleComponents = []
    for (let i = 0; i < geometry.indices.length; i += 3) {
        const triangle = [welded[geometry.indices[i]], welded[geometry.indices[i + 1]], welded[geometry.indices[i + 2]]]
        const component = find(triangle[0])
        triangleComponents.push(component)
        for (let j = 0; j < 3; j++) {
            const a = triangle[j]
            const b = triangle[(j + 1) % 3]
            const key = a < b ? `${a},${b}` : `${b},${a}`
            const edge = edges.get(key) || { count: 0, component }
            edge.count++
            edges.set(key, edge)
        }
    }
    const open = new Set()
    for (const edge of edges.values()) {
        if (edge.count !== 2) open.add(edge.component)
    }
    const result = { representatives, triangleComponents, open }
    components.set(geometry, result)
    return result
}

function getTree(model) {
    const geometry = model.collisionGeometry
    validateGeometry(geometry)
    if (trees.has(geometry)) return trees.get(geometry)
    const vertices = Array.from({ length: geometry.position.length / 3 }, (_, index) =>
        Array.from(geometry.position.slice(index * 3, index * 3 + 3))
    )
    const componentData = componentVertices(geometry)
    const triangles = []
    for (let i = 0; i + 2 < geometry.indices.length; i += 3) {
        const triangle = [vertices[geometry.indices[i]], vertices[geometry.indices[i + 1]], vertices[geometry.indices[i + 2]]]
        if (Math.hypot(...cross(sub(triangle[1], triangle[0]), sub(triangle[2], triangle[0]))) < 1e-12) continue
        triangle.component = componentData.triangleComponents[i / 3]
        triangle.closed = !componentData.open.has(triangle.component)
        triangle.bounds = boundsFor([triangle])
        triangles.push(triangle)
    }
    if (!triangles.length) throw new TypeError('Collision geometry must contain non-degenerate triangles')
    const tree = buildTree(triangles)
    tree.representatives = componentData.representatives.map((index) => vertices[index])
    trees.set(geometry, tree)
    return tree
}

function getCollisionContext(model) {
    const tree = getTree(model)
    const matrix = model.model || mat4.create()
    const scale = model.scale === undefined ? 1 : model.scale
    const cached = contexts.get(model)
    if (cached && cached.tree === tree && cached.scale === scale &&
        cached.matrix.length === matrix.length &&
        cached.matrix.every((value, index) => value === matrix[index])) return cached

    const context = {
        tree,
        matrix: Array.from(matrix),
        scale,
        bounds: new WeakMap(),
        vertices: new WeakMap(),
        triangles: new WeakMap(),
    }
    contexts.set(model, context)
    return context
}

function transformVertex(context, vertex) {
    const transformed = vec3.fromValues(vertex[0], vertex[1], vertex[2])
    vec3.transformMat4(transformed, transformed, context.matrix)
    return Array.from(transformed, (value) => value * context.scale)
}

function getBounds(context, node) {
    if (context.bounds.has(node)) return context.bounds.get(node)
    const source = node.bounds || node
    const min = [Infinity, Infinity, Infinity]
    const max = [-Infinity, -Infinity, -Infinity]
    for (let corner = 0; corner < 8; corner++) {
        const vertex = transformVertex(context, [
            corner & 1 ? source.max[0] : source.min[0],
            corner & 2 ? source.max[1] : source.min[1],
            corner & 4 ? source.max[2] : source.min[2],
        ])
        for (let axis = 0; axis < 3; axis++) {
            min[axis] = Math.min(min[axis], vertex[axis])
            max[axis] = Math.max(max[axis], vertex[axis])
        }
    }
    const bounds = { min, max }
    context.bounds.set(node, bounds)
    return bounds
}

function getVertex(context, vertex) {
    if (!context.vertices.has(vertex)) {
        context.vertices.set(vertex, transformVertex(context, vertex))
    }
    return context.vertices.get(vertex)
}

function getTriangle(context, triangle) {
    if (!context.triangles.has(triangle)) {
        context.triangles.set(triangle, triangle.map((vertex) => getVertex(context, vertex)))
    }
    return context.triangles.get(triangle)
}

export function getCollisionBounds(model) {
    const { center, radius } = boundingSphere(model)
    return {
        min: center.map((value) => value - radius),
        max: center.map((value) => value + radius),
    }
}

export function getCollisionRadius(model) {
    const { center, radius } = boundingSphere(model)
    return Math.hypot(...center) + radius
}

function boundingSphere(model) {
    const geometry = model.collisionGeometry
    validateGeometry(geometry)
    let radius = radii.get(geometry)
    if (radius === undefined) {
        radius = 0
        for (let i = 0; i < geometry.position.length; i += 3) {
            radius = Math.max(radius, Math.hypot(
                geometry.position[i], geometry.position[i + 1], geometry.position[i + 2]
            ))
        }
        radii.set(geometry, radius)
    }
    const matrix = model.model || mat4.create()
    const scale = model.scale === undefined ? 1 : model.scale
    const columns = [[matrix[0], matrix[1], matrix[2]],
        [matrix[4], matrix[5], matrix[6]], [matrix[8], matrix[9], matrix[10]]]
    const factor = Math.sqrt(Math.max(...columns.map((column) =>
        columns.reduce((sum, other) => sum + Math.abs(dot(column, other)), 0)
    )))
    return {
        center: [matrix[12] * scale, matrix[13] * scale, matrix[14] * scale],
        radius: radius * Math.abs(scale) * factor,
    }
}

export function getFormationSpacing(model) {
    return Math.max(model.collisionRadius, boundingSphere(model).radius) * 2 + 0.16
}

function sweepBoxTime(a, b, offset, motion) {
    let entry = 0
    let exit = 1
    for (let axis = 0; axis < 3; axis++) {
        const min = b.min[axis] - a.max[axis] - offset[axis]
        const max = b.max[axis] - a.min[axis] - offset[axis]
        if (Math.abs(motion[axis]) < epsilon) {
            if (min > epsilon || max < -epsilon) return null
        } else {
            let near = min / motion[axis]
            let far = max / motion[axis]
            if (near > far) [near, far] = [far, near]
            entry = Math.max(entry, near)
            exit = Math.min(exit, far)
            if (entry > exit + epsilon) return null
        }
    }
    return exit >= 0 && entry <= 1 ? entry : null
}

function sweepBoxes(a, b, offset, motion, contextA, contextB) {
    return sweepBoxTime(
        getBounds(contextA, a), getBounds(contextB, b), offset, motion
    ) !== null
}

function sweepTriangles(a, b, offset, motion) {
    const ae = [sub(a[1], a[0]), sub(a[2], a[1]), sub(a[0], a[2])]
    const be = [sub(b[1], b[0]), sub(b[2], b[1]), sub(b[0], b[2])]
    const an = cross(ae[0], ae[1])
    const bn = cross(be[0], be[1])
    const axes = [an, bn]
    for (const edge of ae) {
        axes.push(cross(an, edge))
        for (const other of be) axes.push(cross(edge, other))
    }
    for (const edge of be) axes.push(cross(bn, edge))
    let entry = 0
    let exit = 1
    let normal = null
    for (const axis of axes) {
        const length = Math.hypot(...axis)
        if (length < epsilon) continue
        const unit = axis.map((value) => value / length)
        const ap = a.map((vertex) => dot(vertex, unit) + dot(offset, unit))
        const bp = b.map((vertex) => dot(vertex, unit))
        const speed = dot(motion, unit)
        const min = Math.min(...bp) - Math.max(...ap)
        const max = Math.max(...bp) - Math.min(...ap)
        if (Math.abs(speed) < epsilon) {
            if (min > epsilon || max < -epsilon) return null
            continue
        }
        let near = min / speed
        let far = max / speed
        if (near > far) [near, far] = [far, near]
        if (near >= entry - epsilon && near >= -epsilon && (!normal || near > entry)) {
            entry = near
            normal = unit.map((value) => value * (speed > 0 ? -1 : 1))
        }
        exit = Math.min(exit, far)
        if (entry > exit + epsilon) return null
    }
    if (exit < -epsilon || entry > 1) return null
    if (exit < epsilon && Math.hypot(...motion) > epsilon) return null
    if (!normal) {
        if (Math.hypot(...motion) > epsilon) return null
        normal = [0, 0, 0]
    }
    return { time: Math.max(0, entry), normal }
}

function containsPoint(context, point) {
    const tree = context.tree
    const direction = [1, 0.371390676, 0.694746591]
    const distances = new Map()
    const visit = (node) => {
        if (sweepBoxTime({ min: point, max: point }, getBounds(context, node),
            [0, 0, 0], direction.map((value) => value * 1e9)) === null) return
        if (!node.triangles) {
            visit(node.left)
            visit(node.right)
            return
        }
        for (const triangle of node.triangles) {
            if (!triangle.closed) continue
            const [a, b, c] = getTriangle(context, triangle)
            const edge1 = sub(b, a)
            const edge2 = sub(c, a)
            const p = cross(direction, edge2)
            const determinant = dot(edge1, p)
            if (Math.abs(determinant) < epsilon) continue
            const inverse = 1 / determinant
            const t = sub(point, a)
            const u = dot(t, p) * inverse
            if (u < 0 || u > 1) continue
            const q = cross(t, edge1)
            const v = dot(direction, q) * inverse
            if (v < 0 || u + v > 1) continue
            const distance = dot(edge2, q) * inverse
            if (distance > epsilon) {
                if (!distances.has(triangle.component)) distances.set(triangle.component, [])
                distances.get(triangle.component).push(distance)
            }
        }
    }
    visit(tree)
    for (const componentDistances of distances.values()) {
        componentDistances.sort((a, b) => a - b)
        let crossings = 0
        for (let i = 0; i < componentDistances.length; i++) {
            if (i === 0 || componentDistances[i] - componentDistances[i - 1] > epsilon) crossings++
        }
        if (crossings % 2 === 1) return true
    }
    return false
}

export function sweepModels(moving, start, end, other, otherStart = other.position, otherEnd = otherStart) {
    const sphereA = boundingSphere(moving)
    const sphereB = boundingSphere(other)
    const relative = start.map((value, axis) =>
        value + sphereA.center[axis] - otherStart[axis] - sphereB.center[axis]
    )
    const velocity = end.map((value, axis) =>
        value - start[axis] - (otherEnd[axis] - otherStart[axis])
    )
    const speedSquared = dot(velocity, velocity)
    const time = speedSquared > epsilon * epsilon
        ? Math.max(0, Math.min(1, -dot(relative, velocity) / speedSquared)) : 0
    if (Math.hypot(...relative.map((value, axis) => value + velocity[axis] * time)) >
        sphereA.radius + sphereB.radius + epsilon) return null
    const contextA = getCollisionContext(moving)
    const contextB = getCollisionContext(other)
    const a = contextA.tree
    const b = contextB.tree
    const offset = start.map((value, axis) => value - otherStart[axis])
    const motion = end.map((value, axis) =>
        value - start[axis] - (otherEnd[axis] - otherStart[axis])
    )
    if (!sweepBoxes(a, b, offset, motion, contextA, contextB)) return null
    if (sweepBoxes(a, b, offset, [0, 0, 0], contextA, contextB)) {
        if (a.representatives.some((vertex) => containsPoint(
            contextB, getVertex(contextA, vertex).map((value, axis) => value + offset[axis])
        )) || b.representatives.some((vertex) => containsPoint(
            contextA, getVertex(contextB, vertex).map((value, axis) => value - offset[axis])
        ))) {
            const boundsA = getBounds(contextA, a)
            const boundsB = getBounds(contextB, b)
            const centerDelta = boundsA.min.map((value, axis) =>
                (value + boundsA.max[axis] - boundsB.min[axis] - boundsB.max[axis]) / 2 + offset[axis]
            )
            if (dot(centerDelta, motion) >= 0 && Math.hypot(...motion) > epsilon) return null
            return { time: 0, normal: [0, 0, 0] }
        }
    }
    let first = null
    const visit = (left, right) => {
        const entry = sweepBoxTime(
            getBounds(contextA, left), getBounds(contextB, right), offset, motion
        )
        if (entry === null || (first && entry > first.time + epsilon)) return
        if (left.triangles && right.triangles) {
            for (const triangle of left.triangles) {
                for (const otherTriangle of right.triangles) {
                    const triangleEntry = sweepBoxTime(
                        getBounds(contextA, triangle), getBounds(contextB, otherTriangle),
                        offset, motion
                    )
                    if (triangleEntry === null || (first && triangleEntry > first.time + epsilon)) continue
                    const hit = sweepTriangles(
                        getTriangle(contextA, triangle), getTriangle(contextB, otherTriangle),
                        offset, motion
                    )
                    if (hit && (!first || hit.time < first.time)) first = hit
                }
            }
        } else {
            const leftExtent = left.max.reduce((sum, value, axis) => sum + value - left.min[axis], 0)
            const rightExtent = right.max.reduce((sum, value, axis) => sum + value - right.min[axis], 0)
            const pairs = !left.triangles && (right.triangles || leftExtent >= rightExtent)
                ? [[left.left, right], [left.right, right]]
                : [[left, right.left], [left, right.right]]
            const candidates = pairs.map(([a, b]) => ({
                a, b, time: sweepBoxTime(
                    getBounds(contextA, a), getBounds(contextB, b), offset, motion
                ),
            })).filter((candidate) => candidate.time !== null)
            candidates.sort((a, b) => a.time - b.time)
            for (const candidate of candidates) visit(candidate.a, candidate.b)
        }
    }
    visit(a, b)
    return first
}
