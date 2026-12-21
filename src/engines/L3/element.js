/*
 * Copyright 2023 Comcast Cable Communications Management, LLC
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { renderer } from './launch.js'
import {
  parseToObject,
  isObjectString,
  isArrayString,
  isTransition,
  isZeroDurationTransition,
} from '../../lib/utils.js'
import colors from '../../lib/colors/colors.js'

import { Log } from '../../lib/log.js'
import symbols from '../../lib/symbols.js'
import Settings from '../../settings.js'
import shaders from '../../lib/shaders/shaders.js'
import { resolveSpriteTexture } from './spriteTexture.js'

const holderComponentMap = new WeakMap()

// Keep layout order separate from the renderer's mutable z-index order.
const layouts = new WeakMap()
const layoutParents = new WeakMap()

const pendingLayouts = new WeakSet()

/**
 * Re-layouts a layout once per tick, no matter how many children were removed from it.
 * @param {any} layout
 */
const scheduleLayout = (layout) => {
  if (pendingLayouts.has(layout) === true) return
  pendingLayouts.add(layout)
  // Promise microtask instead of queueMicrotask, which older TV browsers lack
  Promise.resolve().then(() => {
    pendingLayouts.delete(layout)
    if (layout.eol !== true) layout.triggerLayout(layout.props)
  })
}

/**
 * Keeps layout membership in sync with the element's parent.
 * @param {any} element
 * @param {any} parent
 * @param {boolean} [deferRelayout] defer the old layout's re-layout to a microtask (used on destroy)
 */
const updateLayoutParent = (element, parent, deferRelayout = false) => {
  const membership = layoutParents.get(element)
  const previous = membership === undefined ? undefined : membership.layout
  const next = layouts.get(parent)
  if (previous === next) return
  if (previous !== undefined) {
    const children = previous.layoutChildren
    // :for teardown destroys from the end, so search from the end
    const index = children.lastIndexOf(element)
    if (index !== -1) children.splice(index, 1)
    element.node.off(membership.event, membership.onLoaded)
    layoutParents.delete(element)
  }
  if (next !== undefined) {
    next.layoutChildren.push(element)
    const onLoaded = () => {
      if (element.eol !== true && next.eol !== true) next.triggerLayout(next.props)
    }
    const event = element.props.raw.__textnode === true ? 'textCalculated' : 'loaded'
    layoutParents.set(element, { layout: next, event, onLoaded })
    element.node.on(event, onLoaded)
  }
  if (previous !== undefined && previous.eol !== true) {
    if (deferRelayout === true) scheduleLayout(previous)
    else previous.triggerLayout(previous.props)
  }
}

/** @param {any} frame */
const spriteFrameKey = (frame) =>
  typeof frame === 'object' && frame !== null ? JSON.stringify(frame) : frame

/**
 * Creates a padding object from a value and direction.
 * @param {number|object|string|undefined} padding - The padding value.
 * @param {string} direction - The layout direction ('vertical' or 'horizontal').
 * @returns {{start: number, end: number, oppositeStart: number, oppositeEnd: number}} The padding object.
 */
const createPaddingObject = (padding, direction) => {
  if (padding === undefined) {
    return { start: 0, end: 0, oppositeStart: 0, oppositeEnd: 0 }
  }

  if (typeof padding === 'number') {
    return { start: padding, end: padding, oppositeStart: padding, oppositeEnd: padding }
  }

  // todo: do we need to do this runtime every time? or can we optimize this?
  if (isObjectString(padding) === true) {
    padding = parseToObject(padding)
  }

  if (typeof padding === 'object') {
    const {
      top = undefined,
      right = undefined,
      bottom = undefined,
      left = undefined,
      x = 0,
      y = 0,
    } = padding

    // use specific values if provided, otherwise fall back to x or y
    return direction === 'vertical'
      ? {
          start: top !== undefined ? top : y,
          end: bottom !== undefined ? bottom : y,
          oppositeStart: left !== undefined ? left : x,
          oppositeEnd: right !== undefined ? right : x,
        }
      : {
          start: left !== undefined ? left : x,
          end: right !== undefined ? right : x,
          oppositeStart: top !== undefined ? top : y,
          oppositeEnd: bottom !== undefined ? bottom : y,
        }
  }
  return { start: 0, end: 0, oppositeStart: 0, oppositeEnd: 0 }
}

/**
 * Layout function for arranging children in a layout container.
 * @param {object} config - The layout configuration object.
 * @this {import('../../component.js').BlitsElement}
 */

const layoutFn = function (config) {
  const w = this.node.w
  const h = this.node.h

  const position = config.direction === 'vertical' ? 'y' : 'x'
  const oppositePosition = config.direction === 'vertical' ? 'x' : 'y'
  const oppositeMount = config.direction === 'vertical' ? 'mountX' : 'mountY'
  const dimension = config.direction === 'vertical' ? 'h' : 'w'
  const oppositeDimension = config.direction === 'vertical' ? 'w' : 'h'
  const padding = createPaddingObject(config.padding, config.direction)

  let offset = padding.start

  const elementChildren = this.layoutChildren
  const childrenLength = elementChildren.length
  let otherDimension = 0
  const gap = config.gap || 0
  for (let i = 0; i < childrenLength; i++) {
    const el = elementChildren[i]
    if (el === undefined || el.props.raw.show === false) continue
    const node = el.node
    node[position] = offset
    node[oppositePosition] = padding.oppositeStart
    // todo: temporary text check, due to 1px width of empty text node
    if (dimension === 'w') {
      offset += node.w + (node.w !== ('text' in node ? 1 : 0) ? gap : 0)
    } else {
      offset += 'text' in node ? (node.w > 1 ? node.h + gap : 0) : node.h !== 0 ? node.h + gap : 0
    }
    otherDimension = Math.max(
      otherDimension,
      node[oppositeDimension] + padding.oppositeStart + padding.oppositeEnd
    )
  }
  // adjust the size of the layout container
  this.node[dimension] = offset - gap + padding.end
  this.node[oppositeDimension] = otherDimension

  const align = {
    start: 0,
    end: 1,
    center: 0.5,
  }[config['align-items'] || 'start']

  if (align !== 0) {
    for (let i = 0; i < childrenLength; i++) {
      const el = elementChildren[i]
      if (el === undefined) continue
      const node = el.node
      node[oppositePosition] = otherDimension * align
      node[oppositeMount] = align
    }
  }

  // emit an updated event
  if ((config['@updated'] !== undefined) & (this.node.w !== w || this.node.h !== h)) {
    config['@updated']({ w: this.node.w, h: this.node.h }, this)
  }

  // trigger layout on parent if parent is a layout
  const membership = layoutParents.get(this)
  const layoutParent = membership === undefined ? undefined : membership.layout
  if (layoutParent !== undefined && layoutParent.eol !== true) {
    layoutParent.triggerLayout(layoutParent.props)
  }
}

/**
 * Keeps track of the percentage used for a prop, so it can be recalculated
 * when the dimensions of the parent change.
 * @param {BlitsElement} element
 * @param {string} prop - The prop using the percentage ('w', 'h', 'x' or 'y').
 * @param {string} v - The percentage string.
 */
const trackPercentage = (element, prop, v) => {
  // a component's wrapper defines the dimensions of its own parent (the holder)
  if (element.props.___wrapper === true) return
  if (element.percentages === undefined) {
    element.percentages = { w: undefined, h: undefined, x: undefined, y: undefined }
    const parent = element.config.parent
    if (parent.percentageChildren === undefined) parent.percentageChildren = []
    parent.percentageChildren.push(element)
  }
  element.percentages[prop] = v
}

/**
 * Recalculates the percentages that are based on the changed dimension of an element.
 * @param {BlitsElement} parent
 * @param {string} base - The changed dimension ('w' or 'h').
 */
const updatePercentages = (parent, base) => {
  // a layout is sized by its children, not the other way around
  if (layouts.has(parent.node) === true) return
  const children = parent.percentageChildren
  const position = base === 'w' ? 'x' : 'y'
  for (let i = 0; i < children.length; i++) {
    const child = children[i]
    const percentages = child.percentages
    if (percentages[position] !== undefined) {
      propsTransformer[position](child.node, percentages[position], child)
    }
    if (percentages[base] !== undefined) {
      propsTransformer[base](child.node, percentages[base], child)
      if (child.percentageChildren !== undefined) updatePercentages(child, base)
    }
    const membership = layoutParents.get(child)
    if (membership !== undefined && membership.layout.eol !== true) {
      membership.layout.triggerLayout(membership.layout.props)
    }
  }
}

/**
 * Parses a percentage string or returns the value as-is.
 * @param {string|number} v - The value to parse (may be a percentage string).
 * @param {string} base - The base property name ('w' or 'h').
 * @param {BlitsElement} element
 * @param {string} prop - The prop the value is used for ('w', 'h', 'x' or 'y').
 * @returns {number|string} The parsed value as a number or the original value.
 */
const parsePercentage = (v, base, element, prop) => {
  if (typeof v === 'string' && v.indexOf('%') === v.length - 1) {
    const parent = element.config.parent
    if (parent === undefined || parent === null) return 0
    trackPercentage(element, prop, v)
    return (parent.node[base] || 0) * (parseFloat(v) / 100) || 0
  }
  if (element.percentages !== undefined) element.percentages[prop] = undefined
  return v
}

/**
 * Unpacks a transition value from an object or returns the value as-is.
 * @param {any} v - The value to unpack.
 * @returns {any} The unpacked value.
 */
const unpackTransition = (v) => {
  if (typeof v !== 'object' || v === null) return v
  if (v.constructor === Object) {
    if ('value' in v === true) {
      return v.value
    }
    if ('transition' in v === true) {
      return unpackTransition(v.transition)
    }
  }
  return v
}

const colorMap = {
  top: 'colorTop',
  bottom: 'colorBottom',
  left: 'colorLeft',
  right: 'colorRight',
}

const setTextureOption = (target, key, value, element) => {
  const opts = target.textureOptions || (element.node && element.node.textureOptions) || {}
  opts[key] = value
  target.textureOptions = opts
}

/**
 * Default text settings for text nodes (initialized on first use).
 * @type {object|null}
 */
let textDefaults = null

/**
 * Inspector enabled flag (initialized on first use).
 * @type {boolean|null}
 */
let inspectorEnabled = null

/**
 * @typedef {import('../../component.js').BlitsElement} BlitsElement
 */
const propsTransformer = {
  __proto__: null,
  parent(target, v) {
    target['parent'] = v === 'root' ? renderer.root : v.node
  },
  rotation(target, v) {
    target['rotation'] = v * (Math.PI / 180)
  },
  rich(target, v) {
    target['richText'] = v
  },
  w(target, v, element) {
    const parsed = parsePercentage(v, 'w', element, 'w')
    target['w'] = parsed
    if (
      element.props.___wrapper === true &&
      element.component.eol !== true &&
      element.component[symbols.holder] !== undefined
    ) {
      element.component[symbols.holder].set('w', parsed)
    }
  },
  h(target, v, element) {
    const parsed = parsePercentage(v, 'h', element, 'h')
    target['h'] = parsed
    if (
      element.props.___wrapper === true &&
      element.component.eol !== true &&
      element.component[symbols.holder] !== undefined
    ) {
      element.component[symbols.holder].set('h', parsed)
    }
  },
  x(target, v, element) {
    target['x'] = parsePercentage(v, 'w', element, 'x')
  },
  y(target, v, element) {
    target['y'] = parsePercentage(v, 'h', element, 'y')
  },
  z(target, v) {
    target['zIndex'] = v
  },
  zIndex(target, v) {
    target['zIndex'] = v
  },
  color(target, v) {
    if (typeof v === 'number') {
      target['color'] = v
    } else if (typeof v === 'string' && v.startsWith('{') === false) {
      target['color'] = colors.normalize(v)
    } else if (typeof v === 'object' || (isObjectString(v) === true && (v = parseToObject(v)))) {
      target['color'] = 0
      for (const key of Object.keys(v)) {
        target[colorMap[key]] = colors.normalize(v[key])
      }
    }
  },
  src(target, v, element) {
    if (typeof v === 'object' || (isObjectString(v) === true && (v = parseToObject(v)))) {
      target['imageType'] = v.type
      if ('keepAlive' in v) {
        setTextureOption(target, 'preventCleanup', v.keepAlive === true, element)
      }
      v = v.src
    }

    // Configure texture loading before invoking the renderer's src setter.
    if (!('w' in element.props.raw) && !('h' in element.props.raw)) {
      target['autosize'] = true
    }
    target['src'] = v

    if (element.props.raw['color'] === undefined) {
      target['color'] = v ? 0xffffffff : 0x00000000
    }
  },
  texture(target, v, element) {
    target['texture'] = v

    if (element.props.raw['color'] === undefined && (v === null || v === undefined)) {
      target['color'] = 0x00000000
    } else if (element.props.raw['color'] === undefined) {
      target['color'] = 0xffffffff
    }
  },
  image(target, v, element) {
    element.props.raw['image'] = v
    if (element[symbols.isSprite] === true && element.node) {
      element._scheduleNativeSpriteSync()
    }
  },
  map(target, v, element) {
    element.props.raw['map'] = v
    if (element[symbols.isSprite] === true && element.node) {
      element._scheduleNativeSpriteSync()
    }
  },
  frame(target, v, element) {
    element.props.raw['frame'] = v
    if (element[symbols.isSprite] === true && element.node) {
      element._scheduleNativeSpriteSync()
    }
  },
  fit(target, v, element) {
    if (v === 'cover' || v === 'contain') {
      setTextureOption(target, 'resizeMode', { type: v }, element)
      return
    }

    if (typeof v === 'object' || (isObjectString(v) === true && (v = parseToObject(v)))) {
      const resizeMode = { type: v.type || 'cover' }

      if (typeof v.position === 'number') {
        resizeMode['clipY'] = resizeMode['clipX'] = v.position
      }

      if (typeof v.position === 'object') {
        resizeMode['clipX'] = 'x' in v.position === true ? v.position.x : null
        resizeMode['clipY'] = 'y' in v.position === true ? v.position.y : null
      }
      setTextureOption(target, 'resizeMode', resizeMode, element)
    }
  },
  rtt(target, v, element) {
    target['rtt'] = v
    if (element.props.raw['color'] === undefined) {
      target['color'] = v === true ? 0xffffffff : 0x00000000
    }
  },
  mount(target, v) {
    if (typeof v === 'object' || (isObjectString(v) === true && (v = parseToObject(v)))) {
      if ('x' in v === true) {
        target['mountX'] = v.x
      }
      if ('y' in v === true) {
        target['mountY'] = v.y
      }
    } else {
      target['mountX'] = v
      target['mountY'] = v
    }
  },
  pivot(target, v) {
    if (typeof v === 'object' || (isObjectString(v) === true && (v = parseToObject(v)))) {
      if ('x' in v === true) {
        target['pivotX'] = v.x
      }
      if ('y' in v === true) {
        target['pivotY'] = v.y
      }
    } else {
      target['pivotX'] = v
      target['pivotY'] = v
    }
  },
  scale(target, v) {
    if (typeof v === 'object' || (isObjectString(v) === true && (v = parseToObject(v)))) {
      if ('x' in v === true) {
        target['scaleX'] = v.x
      }
      if ('y' in v === true) {
        target['scaleY'] = v.y
      }
    } else {
      target['scaleX'] = v
      target['scaleY'] = v
    }
  },
  show(target, v, element) {
    if (v) {
      target['alpha'] = element.props.raw['alpha'] !== undefined ? element.props.raw['alpha'] : 1
    } else {
      target['alpha'] = 0
    }
  },
  alpha(target, v, element) {
    if (element.props.raw['show'] === undefined || element.props.raw['show'] == true) {
      target['alpha'] = v
    }
  },
  rounded(target, v, element) {
    target['rounded'] = v
    if (element.node !== undefined && element.props.elementShader === true) {
      if (
        Array.isArray(v) === false &&
        (typeof v === 'object' || (isObjectString(v) === true && (v = parseToObject(v))))
      ) {
        element.node.props['shader'].props = v
      } else {
        if (isArrayString(v) === true) {
          v = JSON.parse(v)
        }
        element.node.props['shader'].props.radius = v
      }
    }
  },
  border(target, v, element) {
    target['border'] = v

    if (
      element.node !== undefined &&
      element.props.elementShader === true &&
      (typeof v === 'object' || isObjectString(v) === true)
    ) {
      v = shaders.parseProps(v)
      const shader = element.node.props['shader']
      let prefix = shader.shaderKey.startsWith('rounded') ? 'border-' : ''
      for (const key in v) {
        element.node.props['shader'].props[prefix + key] = v[key]
      }
    }
  },
  shadow(target, v, element) {
    target['shadow'] = v
    if (
      element.node !== undefined &&
      element.props.elementShader === true &&
      (typeof v === 'object' || isObjectString(v) === true)
    ) {
      v = shaders.parseProps(v)
      const shader = element.node.props['shader']
      let prefix = shader.shaderKey.startsWith('rounded') ? 'shadow-' : ''
      for (const key in v) {
        element.node.props['shader'].props[prefix + key] = v[key]
      }
    }
  },
  shader(target, v, element) {
    let type = v
    if (typeof v === 'object' || (isObjectString(v) === true && (v = parseToObject(v)))) {
      type = v.type
      v = shaders.parseProps(v)
    }
    target = element.node !== undefined ? element.node : target
    //if v remains a string we can change shader types
    if (typeof v === 'string') {
      target['shader'] = renderer.createShader(type)
      return
    }

    //check again if v is an object since it could have been an object string
    if (typeof v === 'object') {
      if (target.shader !== undefined && type === target.shader.shaderKey) {
        target['shader'].props = v
        return
      }
      target['shader'] = renderer.createShader(type, v)
      return
    }
    target['shader'] = renderer.createShader('DefaultShader')
  },
  clipping(target, v) {
    target['clipping'] = v
  },
  clipradius(target, v) {
    target['clipRadius'] = v
  },
  overflow(target, v) {
    target['clipping'] = !!!v
  },
  font(target, v) {
    target['fontFamily'] = v
  },
  size(target, v) {
    target['fontSize'] = v
  },
  maxwidth(target, v, element) {
    target['maxWidth'] = v
    if (element.props.manualTextContain === true) {
      return
    }
    target['contain'] = element.props.raw.maxheight !== undefined ? 'both' : 'width'
  },
  maxheight(target, v, element) {
    target['maxHeight'] = v
    if (element.props.manualTextContain === true) {
      return
    }
    target['contain'] = element.props.raw.maxwidth !== undefined ? 'both' : 'height'
  },
  maxlines(target, v) {
    target['maxLines'] = v
  },
  textoverflow(target, v) {
    target['overflowSuffix'] = v === false ? ' ' : v === true ? undefined : v
  },
  letterspacing(target, v) {
    target['letterSpacing'] = v || 1
  },
  lineheight(target, v) {
    target['lineHeight'] = v
  },
  contain(target, v, element) {
    target['contain'] = v
    element.props.manualTextContain = true
  },
  align(target, v) {
    target['textAlign'] = v
  },
  content(target, v) {
    target['text'] = '' + v
  },
  placement(target, v, element) {
    let x, y
    if (typeof v === 'object' || (isObjectString(v) === true && (v = parseToObject(v)))) {
      if ('x' in v === true) {
        x = v.x
      }
      if ('y' in v === true) {
        y = v.y
      }
    } else {
      v === 'center' || v === 'right' ? (x = v) : (y = v)
    }

    // Set X position
    if (x === 'center') {
      propsTransformer.x(target, '50%', element)
      target['mountX'] = 0.5
    } else if (x === 'right') {
      propsTransformer.x(target, '100%', element)
      target['mountX'] = 1
    }

    // Set Y position
    if (y === 'middle') {
      propsTransformer.y(target, '50%', element)
      target['mountY'] = 0.5
    } else if (y === 'bottom') {
      propsTransformer.y(target, '100%', element)
      target['mountY'] = 1
    }
  },
  'inspector-data'(target, v) {
    // Skip processing if inspector is not enabled for performance optimization
    if (inspectorEnabled === false) {
      return
    }

    if (typeof v === 'object' || (isObjectString(v) === true && (v = parseToObject(v)))) {
      target['data'] = v
    }
  },
  interactive(target, v) {
    target['interactive'] = v
  },
}

export const elementAttributes = Object.keys(propsTransformer)

/**
 * Writes renderer properties into a creation config, live node, or transition patch.
 * Framework state stays on the element, independent of the output destination.
 */
const transformProp = (element, target, key, value) => {
  const transform = propsTransformer[key]
  if (transform !== undefined) {
    transform(target, unpackTransition(value), element)
  } else {
    element.props[key] = unpackTransition(value)
  }
}

const Element = {
  /**
   * Populates the element with data
   * @this {import('../../component.js').BlitsElement}
   * @param {import('../../component.js').BlitsElementProps} props
   */
  populate(props) {
    props['node'] = this.config.node

    if (props[symbols.isSlot] === true) {
      this[symbols.isSlot] = true
    }

    if (props[symbols.isSprite] === true) {
      this[symbols.isSprite] = true
      this._spriteState = {
        spriteTexture: null,
        currentSrc: null,
        _loadedCb: null,
        _failedCb: null,
        _syncScheduled: false,
        lastTexture: null,
        lastImage: null,
        lastMap: null,
        lastFrameKey: undefined,
      }
    }

    const nodeProps = props.__textnode === true ? { ...textDefaults } : {}
    propsTransformer.parent(nodeProps, props['parent'] || this.config.parent)
    //@ts-ignore This might be a left over from the old code?
    delete props.parent

    this.props.raw = props
    this.props.elementShader = false

    const propKeys = Object.keys(props)
    const length = propKeys.length

    if (
      props['shader'] === undefined &&
      (props['rounded'] !== undefined ||
        props['border'] !== undefined ||
        props['shadow'] !== undefined)
    ) {
      this.props.elementShader = true
      nodeProps['shader'] = shaders.createElementShader(props)
    }

    for (let i = 0; i < length; i++) {
      const key = propKeys[i]
      const value = props[key]
      if (value !== undefined) {
        transformProp(this, nodeProps, key, value)
      }
    }

    // correct for default white nodes (but not for text nodes)
    if (nodeProps['color'] === undefined && '__textnode' in props === false) {
      nodeProps['color'] = 0
    }
    const isTextNode = props.__textnode
    this.node =
      isTextNode === true ? renderer.createTextNode(nodeProps) : renderer.createNode(nodeProps)

    if (this.props['holder'] === true) {
      holderComponentMap.set(this.node, this.component)
    }

    if (this[symbols.isSprite] === true) {
      this._syncNativeSprite()
    } else {
      if (props['@loaded'] !== undefined && typeof props['@loaded'] === 'function') {
        this.node.on('loaded', (el, { type, dimensions }) => {
          props['@loaded']({ w: dimensions.w, h: dimensions.h, type }, this)
        })
      }

      if (props['@error'] !== undefined && typeof props['@error'] === 'function') {
        this.node.on('failed', (el, error) => {
          props['@error'](error, this)
        })
      }
    }

    if (props.__layout === true) {
      this.layoutChildren = []
      layouts.set(this.node, this)
      this.triggerLayout = layoutFn.bind(this)
    }

    updateLayoutParent(this, nodeProps.parent)
    const membership = layoutParents.get(this)
    const layoutParent = membership === undefined ? undefined : membership.layout
    if (layoutParent !== undefined) {
      layoutParent.triggerLayout(layoutParent.props)
    }
  },
  /**
   * Sets framework-provided inspector metadata
   * Only sets if inspector is enabled and in dev mode
   * @param {Object} data - Framework inspector metadata to merge
   */
  setInspectorMetadata(data) {
    if (this.eol === true) return
    // Early return if inspector not enabled (performance optimization)
    if (inspectorEnabled !== true) {
      return
    }

    // Initialize data object if it doesn't exist
    if (this.props['data'] === undefined) {
      this.props['data'] = {}
    }

    // Merge framework data (blits-* keys data attributes)
    Object.assign(this.props['data'], data)

    // Sync to renderer node so inspector can see it
    if (this.node !== undefined && this.node !== null) {
      this.node.data = { ...this.node.data, ...this.props['data'] }
    }
  },
  /**
   * @this {import('../../component.js').BlitsElement}
   */
  _scheduleNativeSpriteSync() {
    if (this[symbols.isSprite] !== true || !this.node || this.eol === true) return
    const st = this._spriteState
    if (st === undefined) return
    if (st._syncScheduled === true) return
    st._syncScheduled = true
    queueMicrotask(() => {
      st._syncScheduled = false
      if (this.eol === true || !this.node) return
      this._syncNativeSprite()
    })
  },
  /**
   * @this {import('../../component.js').BlitsElement}
   */
  _syncNativeSprite() {
    if (this[symbols.isSprite] !== true || !this.node) return
    const st = this._spriteState
    if (st === undefined) return

    const raw = this.props.raw
    const image = raw['image']
    const map = raw['map']
    const frameKey = spriteFrameKey(raw['frame'])

    if (
      st.lastTexture != null &&
      image === st.lastImage &&
      map === st.lastMap &&
      frameKey === st.lastFrameKey
    ) {
      return
    }

    const imageChanged = image !== st.lastImage
    st.lastImage = image
    st.lastMap = map
    st.lastFrameKey = frameKey

    const texture = resolveSpriteTexture(this, renderer, st)
    if (texture === st.lastTexture) return

    st.lastTexture = texture
    this.set('texture', texture)

    if (imageChanged !== true) return

    const prevL = st._loadedCb
    const prevF = st._failedCb
    st._loadedCb =
      raw['@loaded'] && typeof raw['@loaded'] === 'function'
        ? (payload) => {
            const d = payload?.dimensions
            const w = payload?.w ?? payload?.width ?? d?.width ?? d?.w
            const h = payload?.h ?? payload?.height ?? d?.height ?? d?.h
            raw['@loaded']({ w, h }, this)
          }
        : null
    st._failedCb =
      raw['@error'] && typeof raw['@error'] === 'function'
        ? (payload) => raw['@error'](payload, this)
        : null
    if (st.spriteTexture) {
      if (prevL) st.spriteTexture.off('loaded', prevL)
      if (prevF) st.spriteTexture.off('failed', prevF)
      if (st._loadedCb) st.spriteTexture.on('loaded', st._loadedCb)
      if (st._failedCb) st.spriteTexture.on('failed', st._failedCb)
    }
  },
  /**
   * Set an individual property on the node
   *
   * @this {import('../../component').BlitsElement} this
   *
   * @param {import('../..//component.js').BlitsElementProps} prop
   * @param {any} value
   * @returns {void}
   */
  set(prop, value) {
    if (this.eol === true) return
    if (value === undefined) return
    // @ts-ignore
    if (this.props.raw[prop] === value) return
    // @ts-ignore
    this.props.raw[prop] = value

    if (prop === 'color' && typeof value === 'number') {
      // A gradient can share its base color with the new solid color (notably zero).
      // The renderer skips equal base colors, so reset its sides in that case.
      if (this.node.color === value) {
        this.node.colorTop = value
        this.node.colorBottom = value
        this.node.colorLeft = value
        this.node.colorRight = value
      }
      // Use the renderer setter to invalidate colors, including text colors.
      this.node.color = value
      return
    }

    if (isTransition(value) === true && isZeroDurationTransition(value) === false) {
      const target = {}
      transformProp(this, target, prop, value)
      const propsKeys = Object.keys(target)
      if (propsKeys.length === 1) {
        return this.animate(propsKeys[0], target[propsKeys[0]], value.transition)
      }
      for (let i = 0; i < propsKeys.length; i++) {
        this.animate(propsKeys[i], target[propsKeys[i]], value.transition)
      }
    } else {
      transformProp(this, this.node, prop, value)
      if (this.percentageChildren !== undefined && (prop === 'w' || prop === 'h')) {
        updatePercentages(this, prop)
      }
    }

    if (prop === 'parent') updateLayoutParent(this, this.node.parent)
    const membership = layoutParents.get(this)
    const layoutParent = membership === undefined ? undefined : membership.layout
    if (layoutParent !== undefined && layoutParent.eol !== true) {
      layoutParent.triggerLayout(layoutParent.props)
    }
  },
  animate(prop, value, transition) {
    if (this.eol === true) return

    // Clear any existing debounce timeout for this property
    if (this.debounceTimeouts[prop] !== undefined) {
      clearTimeout(this.debounceTimeouts[prop])
      Log.debug(`Cleared debounce timeout for property "${prop}"`)
    }

    // Debounce the animation execution
    this.debounceTimeouts[prop] = setTimeout(() => {
      delete this.debounceTimeouts[prop]
      this._executeAnimation(prop, value, transition)
    }, 0)
  },
  _executeAnimation(prop, value, transition) {
    // check if a transition is already scheduled to run on the same prop
    // and cancels it if it does
    const stateOfAnimation =
      this.scheduledTransitions[prop] !== undefined
        ? this.scheduledTransitions[prop].f.state
        : undefined

    if (
      stateOfAnimation !== undefined &&
      (stateOfAnimation === 'scheduled' || stateOfAnimation === 'running')
    ) {
      this.scheduledTransitions[prop].f.stop(stateOfAnimation === 'running' ? false : true)
    }

    // if current value is the same as the value to animate to, instantly resolve
    if (this.node[prop] === value) return

    const props = {}
    props[prop] = value

    // construct animate function
    const f = this.node.animate(props, {
      duration:
        typeof transition === 'object'
          ? 'duration' in transition
            ? transition.duration
            : 300
          : 300,
      easing:
        typeof transition === 'object'
          ? 'easing' in transition
            ? transition.easing
            : 'ease'
          : 'ease',
      delay: typeof transition === 'object' ? ('delay' in transition ? transition.delay : 0) : 0,
    })

    // capture the current value to be used in the transition start
    const startValue = this.node[prop]

    // schedule the transition for this prop, so it can be canceled /
    // removed if another transition for the same prop starts in the mean time
    this.scheduledTransitions[prop] = {
      v: props[prop],
      f,
    }

    // Update inspector metadata when transition starts
    if (inspectorEnabled === true) {
      this.setInspectorMetadata({ 'blits-isTransitioning': true })
    }

    if (transition.start !== undefined && typeof transition.start === 'function') {
      // fire transition start callback when animation really starts (depending on specified delay)
      f.once('animating', () => {
        if (this.eol === true) return
        transition.start.call(this.component, this, prop, startValue)
      })
    }

    if (layoutParents.has(this)) {
      f.on('tick', () => {
        if (this.eol === true || !this.config) return
        const membership = layoutParents.get(this)
        const parent = membership === undefined ? undefined : membership.layout
        if (parent !== undefined && parent.eol !== true) parent.triggerLayout(parent.props)
      })
    }

    if (this.percentageChildren !== undefined && (prop === 'w' || prop === 'h')) {
      const update = () => {
        if (this.eol !== true) updatePercentages(this, prop)
      }
      f.on('tick', update)
      // no tick is fired for the final value
      f.once('stopped', update)
    }

    if (transition.progress !== undefined && typeof transition.progress === 'function') {
      let prevProgress = 0
      f.on('tick', (_node, { progress }) => {
        if (this.eol === true || !this.config) return
        transition.progress.call(this.component, this, prop, progress, prevProgress)
        prevProgress = progress
      })
    }

    f.once('stopped', () => {
      if (this.eol === true) return
      if (
        this.scheduledTransitions[prop] !== undefined &&
        this.scheduledTransitions[prop].canceled === true
      ) {
        return
      }
      // fire transition end callback when animation ends (if specified)
      if (transition.end && typeof transition.end === 'function') {
        transition.end.call(this.component, this, prop, this.node[prop])
      }
      // remove the prop from scheduled transitions
      delete this.scheduledTransitions[prop]
      // Update inspector metadata when transition ends
      if (inspectorEnabled === true) {
        this.setInspectorMetadata({
          'blits-isTransitioning': Object.keys(this.scheduledTransitions).length > 0,
        })
      }
    })

    // start animation
    f.start()
  },
  destroy() {
    if (this.eol === true) return
    this.eol = true

    if (this.node === null) return

    // many siblings are usually destroyed in the same tick, re-layout once afterwards
    updateLayoutParent(this, undefined, true)
    layouts.delete(this.node)
    if (this.layoutChildren !== undefined) this.layoutChildren.length = 0

    if (this.percentages !== undefined) {
      const siblings = this.config.parent.percentageChildren
      // :for teardown destroys from the end, so search from the end
      siblings.splice(siblings.lastIndexOf(this), 1)
    }

    Log.debug('Deleting Node', this.nodeId)

    if (this[symbols.isSprite] === true && this._spriteState) {
      const st = this._spriteState
      if (st.spriteTexture) {
        if (st._loadedCb) st.spriteTexture.off('loaded', st._loadedCb)
        if (st._failedCb) st.spriteTexture.off('failed', st._failedCb)
      }
      if (st.subTextures) st.subTextures.clear()
      this._spriteState = null
    }

    // Clear all pending debounce timeouts
    const debounceProps = Object.keys(this.debounceTimeouts)
    for (let i = 0; i < debounceProps.length; i++) {
      clearTimeout(this.debounceTimeouts[debounceProps[i]])
    }
    this.debounceTimeouts = null

    // Clearing transition end callback functions
    const transitionProps = Object.keys(this.scheduledTransitions)
    for (let i = 0; i < transitionProps.length; i++) {
      const transition = this.scheduledTransitions[transitionProps[i]]
      if (transition !== undefined) {
        transition.canceled = true
        if (transition.f !== undefined) transition.f.stop()
      }
    }

    // not setting to null and deleting,
    // because transition stopped might still be fired (maybe a renderer fix resolves that)
    this.scheduledTransitions = {}

    this.component = null
    delete this.component

    this.config = null
    delete this.config

    this.props.raw = null
    delete this.props

    this.triggerLayout = null
    delete this.triggerLayout

    this.forComponent = null
    delete this.forComponent

    this.node.destroy()
    this.node = undefined
  },
  get nodeId() {
    return this.node && this.node.id
  },
  get ref() {
    return this.props.ref || null
  },
  get parent() {
    return this.node && this.node.parent
  },
  get children() {
    const allChildren = this.component[symbols.getChildren]()
    const directChildren = []
    const l = allChildren.length
    for (let i = 0; i < l; i++) {
      const child = allChildren[i]
      if (
        child !== undefined &&
        child.parent === (this[symbols.isSlot] ? this.node.children[0] : this.node)
      ) {
        directChildren.push(child)
      }
    }

    return directChildren
  },
}

/**
 * Returns a new Blits Element
 *
 * @param {Object} config - The configuration object for the element
 * @param {import('../../component.js').BlitsComponent} component - The component to which the element belongs
 * @returns {import('../../component.js').BlitsElement} - The new Blits Element
 */
export default (config, component) => {
  if (textDefaults === null) {
    textDefaults = {
      fontSize: 32,
      fontFamily: Settings.get('defaultFont', 'sans-serif'),
    }
  }
  if (inspectorEnabled === null) {
    inspectorEnabled = Settings.get('inspector', false)
  }

  const element = Object.create(Element)

  element.eol = false
  element.props = {}
  element.scheduledTransitions = {}
  element.debounceTimeouts = {}
  element.config = config
  element.component = component

  return element
}
