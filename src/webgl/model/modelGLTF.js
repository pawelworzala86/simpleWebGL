import Mesh from './../mesh.js'
import Model from './model.js'
import GLTFloader from './loaders/gltf.js'
import Scene from './../scene.js'
import TexturedMaterial from './../material/texturedMaterial.js'
import Texture from './../texture.js'
import {
    copyCollisionGeometry,
    createBoundingBoxCollisionGeometry,
} from './../collisionGeometry.js'

const { mat4 } = glMatrix

function findNodePath(node, predicate, path = []) {
    const currentPath = [...path, node]
    if (predicate(node)) return currentPath
    for (const child of node.childrens || []) {
        const foundPath = findNodePath(child, predicate, currentPath)
        if (foundPath) return foundPath
    }
    return null
}

function createCollisionRoot(path) {
    let subtree = path[path.length - 1]
    for (let index = path.length - 2; index > 0; index--) {
        const ancestor = path[index]
        subtree = { model: ancestor.model, childrens: [subtree] }
    }
    return { childrens: [subtree] }
}

function removeGeometryMeshes(node) {
    node.childrens = (node.childrens || []).filter((child) => {
        if (child.geometry) return false
        removeGeometryMeshes(child)
        return true
    })
}

export class ModelGLTF extends Model{
    static async create(gl,fileName){
        const model = new this(gl)
        const fallbackMaterial = new TexturedMaterial(gl)
        fallbackMaterial.uniforms.diffuseTexture = Texture.createWhiteTexture(gl)
        model.material = fallbackMaterial
        model._defaultMaterial = fallbackMaterial

        const gltf = await GLTFloader.load(gl,fileName+'/scene.gltf')
        const materials = gltf.materials.map(materialData=>{
            if(!materialData.baseColorTexture) return fallbackMaterial

            const material = new TexturedMaterial(gl)
            material.uniforms.diffuseTexture = Texture.load(
                gl,
                '/models/'+fileName+'/'+materialData.baseColorTexture
            )
            return material
        })
        const primitiveTypes = [
            gl.POINTS,
            gl.LINES,
            gl.LINE_LOOP,
            gl.LINE_STRIP,
            gl.TRIANGLES,
            gl.TRIANGLE_STRIP,
            gl.TRIANGLE_FAN
        ]

        const createNode = async nodeIndex=>{
            const nodeData = gltf.nodes[nodeIndex]
            const node = new Scene(gl)
            node.name = nodeData.name

            if(nodeData.matrix){
                node.model = new Float32Array(nodeData.matrix)
            }else{
                mat4.fromRotationTranslationScale(
                    node.model,
                    nodeData.rotation || [0, 0, 0, 1],
                    nodeData.translation || [0, 0, 0],
                    nodeData.scale || [1, 1, 1]
                )
            }

            if(nodeData.mesh !== undefined){
                for(const primitive of gltf.meshes[nodeData.mesh]){
                    const geometry = primitive.geometry
                    if(!geometry.indices){
                        const vertexCount = geometry.position.length / 3
                        geometry.indices = Array.from({length: vertexCount}, (_, index)=>index)
                    }

                    const material = materials[primitive.material] || model.material
                    const mode = primitiveTypes[primitive.mode === undefined ? 4 : primitive.mode]
                    if(mode === undefined){
                        throw new RangeError(`Unsupported glTF primitive mode: ${primitive.mode}`)
                    }
                    const mesh = await Mesh.create(gl,material,geometry,mode)
                    mesh.name = primitive.name
                    node.childrens.push(mesh)
                }
            }

            for(const childIndex of nodeData.children || []){
                node.childrens.push(await createNode(childIndex))
            }
            return node
        }

        const scene = gltf.scenes && gltf.scenes[gltf.scene || 0]
        const rootNodes = scene
            ? scene.nodes
            : gltf.nodes
                .map((_, index)=>index)
                .filter(index=>!gltf.nodes.some(node=>(node.children || []).includes(index)))
        for(const nodeIndex of rootNodes || []){
            model.childrens.push(await createNode(nodeIndex))
        }

        model.calculateBBox()
        const collisionMeshPath = findNodePath(
            model,
            (node) => node.geometry && node.name === 'collision'
        )
        if (collisionMeshPath) {
            model.collisionGeometry = copyCollisionGeometry(
                createCollisionRoot(collisionMeshPath)
            )
            const collisionMesh = collisionMeshPath[collisionMeshPath.length - 1]
            const parent = collisionMeshPath[collisionMeshPath.length - 2]
            parent.childrens = parent.childrens.filter((child) => child !== collisionMesh)
        } else {
            const collisionNodePath = findNodePath(
                model,
                (node) => node !== model && !node.geometry && node.name === 'collision'
            )
            if (collisionNodePath) {
                model.collisionGeometry = copyCollisionGeometry(
                    createCollisionRoot(collisionNodePath)
                )
                removeGeometryMeshes(collisionNodePath[collisionNodePath.length - 1])
            } else {
                model.collisionGeometry = createBoundingBoxCollisionGeometry(model.bbox)
            }
        }

        return model
    }
}

export default ModelGLTF