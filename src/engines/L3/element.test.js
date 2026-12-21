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

import test from 'tape'
import element from './element.js'
import { renderer } from './launch.js'
import { EventEmitter } from 'node:events'
import { initLog } from '../../lib/log.js'
import symbols from '../../lib/symbols.js'
import sinon from 'sinon'
import { CoreNode, CoreTextNode } from '@lightningjs/renderer'
import colors from '../../lib/colors/colors.js'
import shaders from '../../lib/shaders/shaders.js' // Changed from './shaderLoader.js'
import Settings from '../../settings.js'

initLog()

// Mock renderer.createShader to prevent "is not a function" errors
// Returns a shader object with the type passed as first argument
if (!renderer.createShader) {
  renderer.createShader = (type, props) => ({ type, ...(props || {}) })
}

// Mock renderer.createTextNode if it doesn't exist
if (!renderer.createTextNode) {
  renderer.createTextNode = () => new EventEmitter()
}

let elementRef

const testRenderer = /** @type {any} */ (renderer)
const testComponent = /** @type {any} */ ({})

/**
 * @param {Record<string, any>} props
 * @returns {import('../../component.js').BlitsElement}
 */
function createNativeSpriteElement(props) {
  const el = element({ parent: { node: { w: 1920, h: 1080 }, props: {} } }, testComponent)
  el.populate({
    parent: { node: new EventEmitter() },
    [symbols.isSprite]: true,
    ...props,
  })
  return el
}

test('Type', (assert) => {
  assert.ok(element instanceof Function, 'Element should be a factory function')
  assert.end()
})

test('Destroy', (assert) => {
  const el = element({}, {})
  el.node = { destroy: () => {} }
  const capture = assert.capture(el.node, 'destroy')

  el.destroy()

  const calls = capture()
  assert.ok(calls.length > 0, 'Node destroy should be invoked')
  assert.end()
})

test('NodeId', (assert) => {
  const el = element({}, {})
  el.node = { id: 123 }

  const result = el.nodeId

  assert.equal(result, 123, 'NodeId should be correct')
  assert.end()
})

test('Ref', (assert) => {
  const el = element({}, {})
  el.props = { ref: 123 }

  const result = el.ref

  assert.equal(result, 123, 'Ref should be correct')
  assert.end()
})

test('Parent', (assert) => {
  const el = element({}, {})
  el.node = { parent: 'foo' }

  const result = el.parent

  assert.equal(result, 'foo', 'Parent should be correct')
  assert.end()
})

test('Children', (assert) => {
  const el = element({}, {})
  el.node = 'foo'
  el.component[symbols.getChildren] = () => [
    { id: 0, parent: 'bar' },
    { id: 1, parent: 'foo' },
    { id: 2, parent: undefined },
    { id: 3, parent: 0 },
    { id: 4, parent: 'foo' },
  ]

  const result = el.children

  assert.equal(result.length, 2, 'Children amount should be correct')
  assert.deepEqual(
    result.map((c) => c.id),
    [1, 4],
    'Children should be correct'
  )
  assert.end()
})

test('Element - Set `w` property', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('w', 100)

  assert.equal(el.node['w'], 100, 'Node w parameter should be set')
  assert.equal(el.props.raw['w'], 100, "Props' raw map entry should be added")
  assert.end()
})

test('Element - Direct compound updates tolerate nested updates from renderer setters', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()
  const writes = []
  Object.defineProperty(el.node, 'scaleX', {
    set(value) {
      writes.push(value)
      el.set('x', 30)
    },
  })

  el.set('scale', { x: 0.5, y: 0.75 })
  el.set('direction', 'vertical')

  assert.deepEqual(writes, [0.5], 'Renderer setter runs once')
  assert.equal(el.node.scaleY, 0.75, 'Nested update does not replace the remaining outputs')
  assert.equal(el.node.x, 30, 'Nested update reaches the renderer')
  assert.equal(el.props.direction, 'vertical', 'Framework configuration stays on the element')
  assert.notOk('direction' in el.node, 'Framework configuration is not forwarded to the renderer')
  assert.end()
})

test('Element - Source updates configure texture loading before invoking the renderer', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()
  let loaded
  Object.defineProperty(el.node, 'src', {
    set(src) {
      loaded = {
        src,
        imageType: this.imageType,
        autosize: this.autosize,
        keepAlive: this.textureOptions.preventCleanup,
      }
    },
  })

  el.set('fit', 'contain')
  el.set('src', { src: 'image.svg', type: 'svg', keepAlive: true })

  assert.deepEqual(
    loaded,
    { src: 'image.svg', imageType: 'svg', autosize: true, keepAlive: true },
    'Source setter sees the complete texture configuration'
  )
  assert.equal(el.node.textureOptions.resizeMode.type, 'contain', 'Existing fit is preserved')
  assert.end()
})

test('Element - Compound transitions collect outputs without writing target values', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()
  const animate = assert.capture(el, 'animate')
  const transition = { value: { x: 0.5, y: 0.75 }, duration: 50 }

  el.set('mount', { transition })

  assert.deepEqual(
    animate().map((call) => call.args),
    [
      ['mountX', 0.5, transition],
      ['mountY', 0.75, transition],
    ],
    'Each transformed property retains the original transition options'
  )
  assert.notOk('mountX' in el.node, 'Animation target is not assigned immediately')
  assert.notOk('mountY' in el.node, 'Neither compound output is assigned immediately')

  el.set('mount', { transition: { value: { x: 0.25, y: 1 }, duration: 0 } })

  assert.equal(el.node.mountX, 0.25, 'Zero-duration compound output is assigned directly')
  assert.equal(el.node.mountY, 1, 'Both zero-duration outputs reach the node')
  assert.equal(animate().length, 0, 'Zero-duration updates do not schedule animations')
  assert.end()
})

test('Element - Text containment is independent of the output destination', (assert) => {
  const create = assert.capture(renderer, 'createTextNode', () => new EventEmitter())
  for (const dimensions of [
    { maxwidth: 200, maxheight: 100 },
    { maxheight: 100, maxwidth: 200 },
  ]) {
    createElement({ props: { __textnode: true, ...dimensions } })
    assert.equal(create().at(-1).args[0].contain, 'both', 'Creation combines both constraints')

    const el = createElement({ props: { __textnode: true } })
    for (const key of Object.keys(dimensions)) {
      el.set(key, dimensions[key])
    }
    assert.equal(el.node.contain, 'both', 'Successive direct updates combine both constraints')

    el.set('contain', 'width')
    el.set('maxheight', 150)
    assert.equal(el.node.contain, 'width', 'Explicit containment takes precedence')

    const animate = assert.capture(el, 'animate')
    el.set('maxwidth', { transition: { value: 300, duration: 50 } })
    assert.deepEqual(
      animate()[0].args,
      ['maxWidth', 300, { value: 300, duration: 50 }],
      'Transition collection respects explicit containment'
    )
  }
  assert.end()
})

test('Element - Explicit shaders reach creation config and reuse matching live shaders', (assert) => {
  const shader = assert.capture(renderer, 'createShader', (type, props) => ({
    shaderKey: type,
    props,
  }))
  const create = assert.capture(renderer, 'createNode', (props) =>
    Object.assign(new EventEmitter(), { shader: props.shader })
  )
  const el = createElement({ props: { shader: { type: 'custom', amount: 1 } } })
  const initial = create()[0].args[0].shader

  assert.equal(initial.shaderKey, 'custom', 'Explicit shader is supplied when creating the node')
  el.set('shader', { type: 'custom', amount: 2 })
  assert.equal(el.node.shader, initial, 'Matching shader is updated rather than recreated')
  assert.equal(el.node.shader.props.amount, 2, 'Live shader receives new properties')
  assert.equal(shader().length, 1, 'Only the initial shader is created')
  assert.end()
})

test('Element - Inspector metadata preserves user data across direct updates', async (assert) => {
  const previous = Settings.get('inspector', false)
  Settings.set('inspector', true)
  try {
    const { default: create } = await import('./element.js?inspector-destination-test')
    assert.capture(renderer, 'createNode', (props) =>
      Object.assign(new EventEmitter(), { data: props.data, destroy() {} })
    )
    const el = create({ parent: { node: {} } }, testComponent)
    el.populate({ 'inspector-data': { label: 'item' } })
    el.set('x', 20)
    el.setInspectorMetadata({ 'blits-componentType': 'Item' })
    el.setInspectorMetadata({ 'blits-isTransitioning': true })

    assert.deepEqual(
      el.node.data,
      { label: 'item', 'blits-componentType': 'Item', 'blits-isTransitioning': true },
      'User data and successive framework metadata survive unrelated updates'
    )
    el.destroy()
    assert.doesNotThrow(() => el.setInspectorMetadata({ label: 'destroyed' }))
  } finally {
    Settings.set('inspector', previous)
  }
  assert.end()
})

test('Element- Set `w` property in percentage', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('w', '50%')

  assert.equal(el.node['w'], 960, 'Node w parameter should be set to 960')
  assert.equal(el.props.raw['w'], '50%', "Props' raw map entry should be added")

  assert.end()
})

test('Element - Set `h` property', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('h', 100)

  assert.equal(el.node['h'], 100, 'Node h parameter should be set')
  assert.equal(el.props.raw['h'], 100, "Props' raw map entry should be added")
  assert.end()
})

test('Element- Set `h` property in percentage', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('h', '50%')

  assert.equal(el.node['h'], 540, 'Node h parameter should be set to 540')
  assert.equal(el.props.raw['h'], '50%', "Props' raw map entry should be added")

  assert.end()
})

test('Element - Set `x` property', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('x', 100)

  assert.equal(el.node['x'], 100, 'Node x parameter should be set')
  assert.equal(el.props.raw['x'], 100, "Props' raw map entry should be added")
  assert.end()
})

test('Element- Set `x` property in percentage', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('x', '50%')

  assert.equal(el.node['x'], 960, 'Node x parameter should be set to 960')
  assert.equal(el.props.raw['x'], '50%', "Props' raw map entry should be added")

  assert.end()
})

test('Element - Set `y` property', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('y', 100)

  assert.equal(el.node['y'], 100, 'Node y parameter should be set')
  assert.equal(el.props.raw['y'], 100, "Props' raw map entry should be added")
  assert.end()
})

test('Element- Set `y` property in percentage', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('y', '50%')

  assert.equal(el.node['y'], 540, 'Node y parameter should be set to 540')
  assert.equal(el.props.raw['y'], '50%', "Props' raw map entry should be added")

  assert.end()
})

test('Element - Percentages follow the dimensions of the parent', (assert) => {
  assert.capture(renderer, 'createNode', (props) => Object.assign(new EventEmitter(), props))
  const parent = createElement({ props: { w: 200, h: 100 } })
  const child = element({ parent }, {})
  child.populate({ parent, w: '50%', h: '50%', x: '10%', y: '20%' })
  const grandChild = element({ parent: child }, {})
  grandChild.populate({ parent: child, w: '50%', h: 10 })

  parent.set('w', 400)

  assert.equal(child.node.w, 200, 'Width should follow the parent width')
  assert.equal(child.node.x, 40, 'X should follow the parent width')
  assert.equal(child.node.h, 50, 'Height should not change with the parent width')
  assert.equal(grandChild.node.w, 100, 'Nested percentages should be updated')

  parent.set('h', 300)

  assert.equal(child.node.h, 150, 'Height should follow the parent height')
  assert.equal(child.node.y, 60, 'Y should follow the parent height')
  assert.equal(grandChild.node.h, 10, 'Fixed dimensions should not change')
  assert.end()
})

test('Element - Percentages stop following the parent when replaced or destroyed', (assert) => {
  assert.capture(renderer, 'createNode', (props) =>
    Object.assign(new EventEmitter(), props, { destroy() {} })
  )
  const parent = createElement({ props: { w: 200, h: 100 } })
  const child = element({ parent }, {})
  child.populate({ parent, w: '50%' })
  const sibling = element({ parent }, {})
  sibling.populate({ parent, w: '25%' })

  child.set('w', 30)
  parent.set('w', 400)
  assert.equal(child.node.w, 30, 'A fixed value should replace the percentage')

  child.set('w', '10%')
  parent.set('w', 500)
  assert.equal(child.node.w, 50, 'A percentage set later should follow the parent')

  child.destroy()
  assert.doesNotThrow(() => parent.set('w', 1000), 'Destroyed children should be ignored')
  assert.equal(sibling.node.w, 250, 'Remaining children should still follow the parent')
  assert.end()
})

test('Element - Placement follows the dimensions of the parent', (assert) => {
  assert.capture(renderer, 'createNode', (props) => Object.assign(new EventEmitter(), props))
  const parent = createElement({ props: { w: 200, h: 100 } })
  const child = element({ parent }, {})
  child.populate({ parent, placement: { x: 'center', y: 'bottom' } })

  parent.set('w', 400)
  parent.set('h', 300)

  assert.equal(child.node.x, 200, 'Child should stay centered')
  assert.equal(child.node.y, 300, 'Child should stay at the bottom')
  assert.end()
})

test('Element - Percentages follow a transition of the parent', (assert) => {
  assert.capture(renderer, 'createNode', (props) => Object.assign(new EventEmitter(), props))
  const parent = createElement({ props: { w: 200, h: 100 } })
  const child = element({ parent }, {})
  child.populate({ parent, w: '50%' })
  const animation = Object.assign(new EventEmitter(), { state: 'idle', start() {}, stop() {} })
  parent.node.animate = () => animation

  parent._executeAnimation('w', 400, { duration: 100 })
  parent.node.w = 300
  animation.emit('tick', parent.node, { progress: 0.5 })
  assert.equal(child.node.w, 150, 'Child should be updated during the transition')

  parent.node.w = 400
  animation.emit('stopped')
  assert.equal(child.node.w, 200, 'Child should be updated when the transition ends')
  assert.end()
})

test('Element - Percentages on a component wrapper do not follow their own holder', (assert) => {
  assert.capture(renderer, 'createNode', (props) => Object.assign(new EventEmitter(), props))
  const holder = createElement({ props: { w: 200, h: 100 } })
  const wrapper = element({ parent: holder }, { [symbols.holder]: holder })
  wrapper.populate({ ___wrapper: true, parent: holder, w: '50%' })

  assert.equal(wrapper.node.w, 100, 'Wrapper should be half of the initial holder width')
  assert.equal(holder.node.w, 100, 'Holder should take over the wrapper width')
  assert.end()
})

test('Element - Set `mount` property', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()
  const value = '{ x: 10, y: 20 }'

  el.set('mount', value)

  assert.equal(el.node['mountX'], 10, 'Node mountX parameter should be set')
  assert.equal(el.node['mountY'], 20, 'Node mountY parameter should be set')
  assert.equal(el.props.raw['mount'], value, "Props' raw map entry should be added")
  assert.end()
})

test('Element - Set `color` property', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('color', 'azure')

  assert.equal(el.node['color'], '0xf0ffffff', 'Node color parameter should be set')
  assert.equal(el.props.raw['color'], 'azure', "Props' raw map entry should be added")
  assert.end()
})

test('Element - Packed colors populate regular and text nodes', (assert) => {
  for (const __textnode of [false, true]) {
    const create = assert.capture(
      renderer,
      __textnode ? 'createTextNode' : 'createNode',
      () => new EventEmitter()
    )
    for (const color of [0, 0x12345678, 0x800000ff, 0xffffffff]) {
      const el = createElement({ props: { color, __textnode } })
      assert.equal(create().at(-1).args[0].color, color, 'Creation preserves packed RGBA')
      assert.equal(el.props.raw.color, color, 'Raw color is preserved')
    }
  }
  assert.end()
})

test('Element - Packed color updates use renderer setters', (assert) => {
  for (const Node of [CoreNode, CoreTextNode]) {
    assert.capture(renderer, 'createNode', () => new EventEmitter())
    const el = createElement()
    // Exercise real renderer color setters without creating a rendering stage.
    el.node = Object.assign(Object.create(Node.prototype), { props: { color: 0 }, updateType: 0 })
    const normalize = sinon.spy(colors, 'normalize')
    try {
      for (const color of [0x12345678, 0x800000ff, 0xffffffff, 0]) {
        el.set('color', color)
        assert.equal(el.node.color, color, 'Packed color reaches renderer unchanged')
        assert.equal(el.props.raw.color, color, 'Raw color stays synchronized')
        assert.ok(el.node.updateType, 'Renderer is invalidated')
        el.node.updateType = 0
        el.set('color', color)
        assert.equal(el.node.updateType, 0, 'Repeated assignments do not invalidate')
      }
      assert.equal(normalize.callCount, 0, 'Numeric updates skip string normalization')
      el.set('color', 'red')
      assert.equal(el.node.color, '0xff0000ff', 'String colors still work')
      el.set('color', { top: 'red', bottom: 'blue' })
      assert.equal(el.node.colorTl, '0xff0000ff', 'Gradient top is applied')
      assert.equal(el.node.colorBl, '0x0000ffff', 'Gradient bottom is applied')
      el.set('color', 0)
      for (const corner of ['colorTl', 'colorTr', 'colorBl', 'colorBr']) {
        assert.equal(el.node[corner], 0, 'Transparent zero clears gradient corners')
      }
      el.set('color', "{left: 'red', right: 'blue'}")
      el.set('color', 0xffffffff)
      assert.equal(el.node.colorTl, 0xffffffff, 'Packed white replaces gradient')
      el.set('color', 'azure')
      assert.equal(el.node.color, '0xf0ffffff', 'String color replaces packed white')
    } finally {
      normalize.restore()
    }
  }
  assert.end()
})

test('Element - Set `src` property', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()
  const value = 'assets/image.jpg'

  el.set('src', value)

  assert.equal(el.node['src'], value, 'Node src parameter should be set')
  assert.equal(el.props.raw['src'], value, "Props' raw map entry should be added")
  assert.equal(el.node['color'], 0xffffffff, 'Props default color parameter should be set')
  assert.end()
})

test('Element - Set `src` property with keepAlive option', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()
  const value = { src: 'assets/image.jpg', type: 'regular', keepAlive: true }

  el.set('src', value)

  assert.equal(el.node['src'], value.src, 'Node src parameter should be set')
  assert.equal(el.node['imageType'], value.type, 'Node imageType parameter should be set')
  assert.ok(el.node['textureOptions'] instanceof Object, 'textureOptions should be an object')
  assert.equal(
    el.node['textureOptions']['preventCleanup'],
    true,
    'Node textureOptions.preventCleanup should be true'
  )
  assert.equal(el.props.raw['src'], value, "Props' raw map entry should be added")
  assert.end()
})

test('Element - Update `src.keepAlive` reactively', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('src', { src: 'assets/image.jpg', keepAlive: true })
  el.set('src', { src: 'assets/image.jpg', keepAlive: false })

  assert.equal(
    el.node['textureOptions']['preventCleanup'],
    false,
    'Node textureOptions.preventCleanup should be updated to false'
  )
  assert.end()
})

test('Element - Set `texture` property', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('texture', 'foo')

  assert.equal(el.node['texture'], 'foo', 'Node texture parameter should be set')
  assert.equal(el.props.raw['texture'], 'foo', "Props' raw map entry should be added")
  assert.equal(el.node['color'], 0xffffffff, 'Props default color parameter should be set')
  assert.end()
})

test('Element - Set `fit` property with a string type value', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  const fitVal = 'contain'
  el.set('fit', fitVal)

  assert.ok(el.node['textureOptions'] instanceof Object, 'textureOptions should be an object')
  assert.ok(
    el.node['textureOptions']['resizeMode'] instanceof Object,
    'resizeMode should be an object'
  )
  assert.equal(
    el.node['textureOptions']['resizeMode']['type'],
    fitVal,
    'Node resizeMode "type" parameter should be set'
  )
  assert.equal(el.props.raw['fit'], fitVal, "Props' raw map entry should be added")
  assert.end()
})

test('Element - Set `fit` property with an object type value', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  const fitVal = "{type: 'cover', position: {x: 0, y:1}}"
  el.set('fit', fitVal)

  assert.equal(
    el.node['textureOptions']['resizeMode']['type'],
    'cover',
    'Node resizeMode "type" parameter should be set'
  )
  assert.equal(
    el.node['textureOptions']['resizeMode']['clipX'],
    0,
    'Node resizeMode "clipX" parameter should be set to correct value'
  )
  assert.equal(
    el.node['textureOptions']['resizeMode']['clipY'],
    1,
    'Node resizeMode "clipY" parameter should be set to correct value'
  )
  assert.equal(el.props.raw['fit'], fitVal, "Props' raw map entry should be added")
  assert.end()
})

test('Element - Set `fit` property with position key as a string type value', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  const fitVal = "{type: 'cover', position: 1}"
  el.set('fit', fitVal)

  assert.equal(
    el.node['textureOptions']['resizeMode']['type'],
    'cover',
    'Node resizeMode "type" parameter should be set'
  )
  assert.equal(
    el.node['textureOptions']['resizeMode']['clipX'],
    1,
    'Node resizeMode "clipX" parameter should be set to correct value'
  )
  assert.equal(
    el.node['textureOptions']['resizeMode']['clipY'],
    1,
    'Node resizeMode "clipY" parameter should be set to correct value'
  )
  assert.equal(el.props.raw['fit'], fitVal, "Props' raw map entry should be added")
  assert.end()
})

test('Element - Set `fit` property should not set not required keys', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  const fitVal = "{type: 'cover', dummy1: 0, dummy2: 0}"
  el.set('fit', fitVal)

  assert.equal(
    el.node['textureOptions']['resizeMode']['type'],
    'cover',
    'Node resizeMode "type" parameter should be set'
  )
  assert.equal(
    el.node['textureOptions']['resizeMode']['dummy1'],
    undefined,
    'Props resizeMode "dummy1" parameter should not be set'
  )
  assert.equal(
    el.node['textureOptions']['resizeMode']['dummy2'],
    undefined,
    'Props resizeMode "dummy2" parameter should not be set'
  )
  assert.end()
})

test('Element - Set `src.keepAlive` then `fit` preserves both textureOptions', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('src', { src: 'assets/image.jpg', keepAlive: true })
  el.set('fit', 'contain')

  assert.equal(
    el.node['textureOptions']['preventCleanup'],
    true,
    'Node textureOptions.preventCleanup should be preserved'
  )
  assert.equal(
    el.node['textureOptions']['resizeMode']['type'],
    'contain',
    'Node resizeMode.type should be set'
  )
  assert.end()
})

test('Element - Set `fit` then `src.keepAlive` preserves both textureOptions', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('fit', 'cover')
  el.set('src', { src: 'assets/image.jpg', keepAlive: true })

  assert.equal(
    el.node['textureOptions']['resizeMode']['type'],
    'cover',
    'Node resizeMode.type should be preserved'
  )
  assert.equal(
    el.node['textureOptions']['preventCleanup'],
    true,
    'Node textureOptions.preventCleanup should be set'
  )
  assert.end()
})

test('Element - Set `placement` property with value `center`', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('placement', 'center')

  assert.equal(el.node['mountX'], 0.5, 'Node mountX parameter should set to 0.5')
  assert.equal(
    el.node['x'],
    960,
    'Node x parameter should set to half of parent node width (w), 960'
  )
  assert.equal(
    el.node['y'],
    undefined,
    'Node Y parameter should not be modified from default value'
  )

  assert.end()
})

test('Element - Set `placement` property with value `right`', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('placement', 'right')

  assert.equal(el.node['mountX'], 1, 'Node mountX parameter should set to 1')
  assert.equal(
    el.node['x'],
    1920,
    'Node x parameter should set to parent node full width (w), 1920'
  )
  assert.equal(
    el.node['y'],
    undefined,
    'Node Y parameter should not be modified from default value'
  )

  assert.end()
})

test('Element - Set `placement` property with value `middle`', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('placement', 'middle')

  assert.equal(el.node['mountY'], 0.5, 'Node mountY parameter should set to 0.5')
  assert.equal(el.node['y'], 540, 'Node Y parameter should set to half of parent node height, 540')
  assert.equal(
    el.node['x'],
    undefined,
    'Node X parameter should not be modified from default value'
  )

  assert.end()
})

test('Element - Set `placement` property with value `bottom`', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('placement', 'bottom')

  assert.equal(el.node['mountY'], 1, 'Node mountY parameter should set to 1')
  assert.equal(el.node['y'], 1080, 'Node Y parameter should set to parent node full height, 1080')
  assert.equal(
    el.node['x'],
    undefined,
    'Node X parameter should not be modified from default value'
  )

  assert.end()
})

test('Element - Set `placement` property with value `bottom` & x = 300', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('placement', 'bottom')

  assert.equal(el.node['mountY'], 1, 'Node mountY parameter should set to 1')
  assert.equal(el.node['y'], 1080, 'Node Y parameter should set to parent node full height, 1080')

  el.set('x', 300)

  assert.equal(el.node['x'], 300, 'Node x parameter should set custom value 300')

  assert.end()
})

test('Element - Set `placement` property with object value `{x:"center", y:"middle"}`', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('placement', "{x:'center', y:'middle'}")

  assert.equal(el.node['mountX'], 0.5, 'Node mountX parameter should set to 0.5')
  assert.equal(
    el.node['x'],
    960,
    'Node x parameter should set to half of parent node width (w), 960'
  )

  assert.equal(el.node['mountY'], 0.5, 'Node mountY parameter should set to 0.5')
  assert.equal(el.node['y'], 540, 'Node Y parameter should set to half of parent node height, 540')

  assert.end()
})

test('Element - Set `placement` property with object value `{x:"center", y:"bottom"}`', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('placement', "{x:'center', y:'bottom'}")

  assert.equal(el.node['mountX'], 0.5, 'Node mountX parameter should set to 0.5')
  assert.equal(
    el.node['x'],
    960,
    'Node x parameter should set to half of parent node width (w), 960'
  )

  assert.equal(el.node['mountY'], 1, 'Node mountY parameter should set to 1')
  assert.equal(el.node['y'], 1080, 'Node Y parameter should set to parent node full height , 1080')

  assert.end()
})

test('Element - Set `placement` property with object value `{x:"right", y:"middle"}`', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('placement', "{x:'right', y:'middle'}")

  assert.equal(el.node['mountX'], 1, 'Node mountX parameter should set to 1')
  assert.equal(
    el.node['x'],
    1920,
    'Node x parameter should set to parent node full width (w), 1920'
  )

  assert.equal(el.node['mountY'], 0.5, 'Node mountY parameter should set to 0.5')
  assert.equal(el.node['y'], 540, 'Node Y parameter should set to half of parent node height, 540')

  assert.end()
})

test('Element - Set `placement` property with object value `{x:"right", y:"bottom"}`', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('placement', "{x:'right', y:'bottom'}")

  assert.equal(el.node['mountX'], 1, 'Node mountX parameter should set to 1')
  assert.equal(
    el.node['x'],
    1920,
    'Node x parameter should set to parent node full width (w), 1920'
  )

  assert.equal(el.node['mountY'], 1, 'Node mountY parameter should set to 1')
  assert.equal(el.node['y'], 1080, 'Node Y parameter should set to parent node height, 1080')

  assert.end()
})

test('Element - Set `float` property with value `unknown`', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('float', 'unknown')

  assert.equal(el.node['mountX'], undefined, 'Node mountX parameter should not be changed')
  assert.equal(el.node['x'], undefined, 'Node x parameter should not get updated')

  assert.end()
})

test('Element - Set `show` property as false', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = createElement()

  el.set('w', 960)
  el.set('h', 540)

  el.set('show', false)

  elementRef = el

  assert.equal(el.node['alpha'], 0, 'Node alpha parameter should set to 0')

  assert.end()
})

test('Element - Set `show` property as false', (assert) => {
  const el = elementRef

  el.set('show', true)

  assert.equal(el.node['alpha'], 1, 'Node alpha parameter should be set')
  assert.equal(el.node['w'], 960, 'Node w parameter should be set')
  assert.equal(el.node['h'], 540, 'Node h parameter should be set')

  assert.end()
})

test('Element - Set `w` property through transition', (assert) => {
  assert.capture(renderer, 'createNode', () => new CustomNode())
  const el = createElement()
  const animate = assert.capture(el, 'animate')

  el.set('w', { transition: { value: 100 } })

  assert.deepEqual(animate()[0].args, ['w', 100, { value: 100 }], 'Transformed value is animated')
  assert.equal(el.node.w, 0, 'Transition does not write its target value immediately')
  assert.end()
})

test('Element - Listen to transition start callback on `w` prop changes', (assert) => {
  assert.capture(renderer, 'createNode', () => new CustomNode())
  const startSpy = sinon.spy()
  const el = createElement()

  el.set('w', { transition: { value: 100, start: startSpy } })

  assert.equal(el.node.w, 0, 'Transition starts from the current node value')
  setTimeout(() => {
    assert.ok(startSpy.calledOnce, 'Transition start callback should be called once')
    assert.equal(
      startSpy.getCall(0).args.length,
      3,
      'Transition start callback should be called with three arguments'
    )
    assert.equal(
      startSpy.getCall(0).args[0],
      el,
      'Transition start callback first argument should be element itself'
    )
    assert.equal(
      startSpy.getCall(0).args[1],
      'w',
      'Transition start callback second argument should be `w` property'
    )
    assert.equal(
      startSpy.getCall(0).args[2],
      0,
      'Transition start callback third argument value should be an initial value of `0`'
    )
    assert.end()
  }, 100)
})

test('Element - Cancel transition running on same prop `W` ', (assert) => {
  assert.capture(renderer, 'createNode', () => new CustomNode())
  const clock = sinon.useFakeTimers()
  try {
    const el = createElement()
    const animate = sinon.spy(el.node, 'animate')
    el.set('w', { transition: { value: 50 } })
    el.set('w', { transition: { value: 100 } })
    clock.tick(0)
    assert.equal(animate.callCount, 1, 'Only the latest update reaches the renderer')
    assert.deepEqual(animate.firstCall.args[0], { w: 100 }, 'Latest transformed value is animated')
    el.destroy()
  } finally {
    clock.restore()
  }
  assert.end()
})

test('Element - Layout with horizontal direction layout use cases', (assert) => {
  assert.capture(renderer, 'createNode', () => new CustomNode())

  const CHILD_1_WIDTH = 500
  const CHILD_2_WIDTH = 250
  const CHILD_HEIGHT = 0
  const GAP = 30

  const layoutUpdateSpy = sinon.spy()

  const layoutEl = createLayoutElement('horizontal', GAP, layoutUpdateSpy)

  // Creating two elements which will be children to parentEl
  const child1 = element({ parent: layoutEl }, {})
  const child2 = element({ parent: layoutEl }, {})

  // To bind layout function to each children
  child1.populate({})
  child2.populate({})

  // Adding children element nodes to layout Element node
  layoutEl.node.children.push(child1.node)
  layoutEl.node.children.push(child2.node)

  // Initial width, x, y, height of each element is, 0
  // Setting child1 width to 500, should effect child 2 X position
  child1.set('w', CHILD_1_WIDTH)

  assert.equal(child1.node['w'], CHILD_1_WIDTH, 'Child 1 Node w parameter should be set')
  assert.equal(
    child2.node['x'],
    CHILD_1_WIDTH + GAP,
    'Child 2 Node X parameter should be layout gap + child 1 w'
  )

  assert.equal(layoutUpdateSpy.callCount, 2, 'Layout updated callback should be called 2 times')
  assert.equal(
    layoutUpdateSpy.getCall(0).args.length,
    2,
    'Layout updated callback should be called with 2 arguments'
  )
  assert.equal(
    layoutUpdateSpy.getCall(1).args[0].w,
    CHILD_1_WIDTH,
    'Layout w should be equal to Child1 w'
  )
  assert.equal(
    layoutUpdateSpy.getCall(1).args[0].h,
    CHILD_HEIGHT,
    'Layout height should be equal to Child1 or Child 2 height'
  )

  child2.set('w', CHILD_2_WIDTH)
  assert.equal(child2.node['w'], CHILD_2_WIDTH, 'Child 2 Node w parameter should be set')
  assert.equal(layoutUpdateSpy.callCount, 3, 'Layout updated callback call count should be 3')
  assert.equal(
    layoutUpdateSpy.getCall(2).args[0].w,
    CHILD_1_WIDTH + GAP + CHILD_2_WIDTH,
    'Layout w should be equal to Child1 w + gap + Child2 w'
  )
  assert.equal(
    layoutUpdateSpy.getCall(2).args[0].h,
    CHILD_HEIGHT,
    'Layout height should be equal to Child1 or Child 2 height'
  )

  assert.end()
})

test('Element - Layout with vertical direction use case', (assert) => {
  assert.capture(renderer, 'createNode', () => new CustomNode())

  const CHILD_1_HEIGHT = 500
  const CHILD_2_HEIGHT = 250
  const CHILD_WIDTH = 0
  const GAP = 30

  const layoutUpdateSpy = sinon.spy()

  const layoutEl = createLayoutElement('vertical', GAP, layoutUpdateSpy)

  // Creating two elements which will be children to parentEl
  const child1 = element({ parent: layoutEl }, {})
  const child2 = element({ parent: layoutEl }, {})

  // To bind layout function to each children
  child1.populate({})
  child2.populate({})

  // Adding children element nodes to layout Element node
  layoutEl.node.children.push(child1.node)
  layoutEl.node.children.push(child2.node)

  // Initial w, x, y, height of each element is, 0
  // Setting Child1 height to 500, should effect Child 2 Y position
  child1.set('h', CHILD_1_HEIGHT)

  assert.equal(child1.node['h'], CHILD_1_HEIGHT, 'Child 1 Node height parameter should be set')
  assert.equal(
    child2.node['y'],
    CHILD_1_HEIGHT + GAP,
    'Child 2 Node y parameter should be layout gap + Child 1 height'
  )

  assert.equal(layoutUpdateSpy.callCount, 2, 'Layout updated callback should be called 2 times')
  assert.equal(
    layoutUpdateSpy.getCall(0).args.length,
    2,
    'Layout updated callback should be called with 2 arguments'
  )
  assert.equal(
    layoutUpdateSpy.getCall(1).args[0].h,
    CHILD_1_HEIGHT,
    'Layout height should be equal to Child1 height'
  )
  assert.equal(
    layoutUpdateSpy.getCall(1).args[0].w,
    CHILD_WIDTH,
    'Layout w should be equal to Child1 or Child 2 w'
  )

  child2.set('h', CHILD_2_HEIGHT)
  assert.equal(child2.node['h'], CHILD_2_HEIGHT, 'Child 2 Node height parameter should be set')
  assert.equal(layoutUpdateSpy.callCount, 3, 'Layout updated callback call count should be 3')
  assert.equal(
    layoutUpdateSpy.getCall(2).args[0].h,
    CHILD_1_HEIGHT + GAP + CHILD_2_HEIGHT,
    'Layout height should be equal to Child1 height + gap + Child2 height'
  )
  assert.equal(
    layoutUpdateSpy.getCall(2).args[0].w,
    CHILD_WIDTH,
    'Layout w should be equal to Child1 or Child 2 w'
  )

  assert.end()
})

test('Element - Create Text Node', (assert) => {
  assert.capture(renderer, 'createTextNode', () => new EventEmitter())
  const el = createElement({ props: { __textnode: true } })
  const title = 'Welcome to Blits'

  el.set('content', title)

  assert.equal(el.node['text'], title, 'Node text parameter should be set')
  assert.equal(el.props.raw['content'], title, "Props' raw map entry should be added")
  assert.end()
})

test('Element - Create Text Node with supported props', (assert) => {
  assert.capture(renderer, 'createTextNode', () => new EventEmitter())
  const el = createElement({ props: { __textnode: true } })
  const title = 'Welcome to Blits'

  el.set('content', title)
  assert.equal(el.node['text'], title, 'Node text parameter should be set')

  el.set('textoverflow', true)
  assert.equal(el.node['overflowSuffix'], undefined, 'Node textoverflow parameter should be set')
  assert.equal(el.node['textoverflow'], undefined, 'Props textoverflow parameter should be set')

  el.set('letterspacing', 10)
  assert.equal(el.node['letterSpacing'], 10, 'Node letterSpacing parameter should be set')

  el.set('lineheight', 20)
  assert.equal(el.node['lineHeight'], 20, 'Node lineHeight parameter should be set')

  assert.end()
})

test('Element - Create Text Node with supported props 2', (assert) => {
  assert.capture(renderer, 'createTextNode', () => new EventEmitter())
  const el = createElement({ props: { __textnode: true } })
  const title = 'Welcome to Blits'

  el.set('content', title)

  el.set('maxheight', 35)

  el.set('maxlines', 2)
  assert.equal(el.node['maxLines'], 2, 'Node maxLines parameter should be set')

  el.set('align', 'center')
  assert.equal(el.node['textAlign'], 'center', 'Node textAlign parameter should be set')

  assert.end()
})

test((assert) => {
  assert.capture(renderer, 'createTextNode', () => new EventEmitter())
  const el = createElement({ props: { __textnode: true } })
  const title = 'Welcome to Blits'

  el.set('content', title)

  el.set('maxwidth', 500)

  el.set('clipping', true)
  assert.equal(el.node['clipping'], true, 'Node clipping parameter should be set')

  el.set('overflow', true)
  assert.equal(el.node['clipping'], false, 'overflow attribute should set node clipping parameter')

  el.set('clipradius', 20)
  assert.equal(el.node['clipRadius'], 20, 'Node clipRadius parameter should be set')

  assert.end()
})

test('Element - Transition an element property with progress callback', (assert) => {
  assert.capture(renderer, 'createNode', () => new CustomNode())
  const clock = sinon.useFakeTimers()
  try {
    const el = createElement()
    const progSpy = sinon.spy()
    el.set('w', { transition: { value: 100, progress: progSpy } })
    clock.tick(300)
    assert.equal(el.node.w, 100, 'Transition reaches its target')
    assert.equal(progSpy.callCount, 10, 'Progress callback runs on animation ticks')
  } finally {
    clock.restore()
  }
  assert.end()
})

test('Element - Transition an element property with end callback', (assert) => {
  assert.capture(renderer, 'createNode', () => new CustomNode())
  const clock = sinon.useFakeTimers()
  try {
    const el = createElement()
    const endSpy = sinon.spy()
    el.set('w', { transition: { value: 100, end: endSpy } })
    clock.tick(300)
    assert.equal(el.node.w, 100, 'Transition reaches its target')
    assert.ok(endSpy.calledOnce, 'End callback runs once')
  } finally {
    clock.restore()
  }
  assert.end()
})

test('Element - Zero duration transition sets value directly without animating', (assert) => {
  const customNode = new CustomNode()
  assert.capture(renderer, 'createNode', () => customNode)
  const el = createElement()

  const animateSpy = sinon.spy(customNode, 'animate')

  el.set('w', { transition: { value: 200, duration: 0 } })

  assert.equal(customNode.w, 200, 'Node w should be set directly to 200')
  assert.equal(animateSpy.callCount, 0, 'animate should not be called for zero duration transition')

  animateSpy.restore()
  assert.end()
})

test('Element - Zero duration transition on multiple properties sets values directly', (assert) => {
  const customNode = new CustomNode()
  assert.capture(renderer, 'createNode', () => customNode)
  const el = createElement()

  const animateSpy = sinon.spy(customNode, 'animate')

  el.set('x', { transition: { value: 50, duration: 0 } })
  el.set('y', { transition: { value: 75, duration: 0 } })

  assert.equal(customNode.x, 50, 'Node x should be set directly to 50')
  assert.equal(customNode.y, 75, 'Node y should be set directly to 75')
  assert.equal(
    animateSpy.callCount,
    0,
    'animate should not be called for any zero duration transition'
  )

  animateSpy.restore()
  assert.end()
})

test('Element - Non-zero duration transition calls animate', (assert) => {
  const customNode = new CustomNode()
  assert.capture(renderer, 'createNode', () => customNode)
  const el = createElement()

  const animateSpy = sinon.spy(customNode, 'animate')

  el.set('w', { transition: { value: 300, duration: 500 } })

  assert.equal(customNode.w, 0, 'Non-zero transition leaves the current value until animation')
  assert.equal(animateSpy.callCount, 0, 'animate is debounced via setTimeout(0)')

  setTimeout(() => {
    assert.equal(
      animateSpy.callCount,
      1,
      'animate should be called once for non-zero duration transition'
    )
    assert.equal(customNode.w, 300, 'Node w should be set to 300 after animation')

    animateSpy.restore()
    assert.end()
  }, 1000)
})

test('Element - Destroy created Element node', (assert) => {
  assert.capture(renderer, 'createNode', () => new CustomNode())
  const el = createElement()
  el.set('w', { transition: { value: 100, duration: 4000 } })
  el.destroy()
  assert.equal(el.node, undefined, 'Node should be set to undefined')
  assert.equal(el.component, undefined, 'Component should be deleted from element')
  assert.equal(el.props, undefined, 'Props should be deleted from element')
  assert.equal(el.config, undefined, 'Config should be deleted from element')
  assert.equal(el.triggerLayout, undefined, 'TriggerLayout should be deleted from element')
  assert.end()
})

test('Element - Element with error callback', (assert) => {
  const customNode = new CustomNode()
  assert.capture(renderer, 'createNode', () => customNode)

  const errSpy = sinon.spy()

  const el = createElement({
    props: {
      '@error': errSpy,
    },
  })

  assert.equal(el.props['@error'], errSpy, 'Props @error parameter should be set')
  assert.equal(el.props.raw['@error'], errSpy, "Prop's raw map entry should be added")
  customNode.fail()
  assert.ok(errSpy.calledOnce, 'error callback should be called once')
  assert.end()
})

test('Element - Element with loaded callback', (assert) => {
  assert.capture(renderer, 'createNode', () => new CustomNode())

  const loadedFun = () => {}
  const el = createElement({
    props: {
      '@loaded': loadedFun,
    },
  })
  assert.equal(el.props['@loaded'], loadedFun, 'Props @loaded parameter should be set')
  assert.equal(el.props.raw['@loaded'], loadedFun, "Prop's raw map entry should be added")

  assert.end()
})

class CustomAnimator extends EventEmitter {
  constructor(node, props, transObj) {
    super()
    this.node = node
    this.props = props
    this.transObj = transObj
    this.state = 'init'
  }

  start() {
    this.state = 'scheduled'
    this.emit('animating')

    let elapsed = 0
    const tickInterval = this.transObj.duration / 10
    const propsKeys = Object.keys(this.props)
    const valueChunk = this.props[propsKeys[0]] / 10
    let valueCounter = 0
    const tickTimer = setInterval(() => {
      elapsed += tickInterval
      valueCounter++
      this.emit('tick', {}, { progress: valueChunk * valueCounter })
      if (elapsed >= this.transObj.duration) {
        clearInterval(tickTimer)
        this.node[propsKeys[0]] = this.props[propsKeys[0]]
        this.emit('stopped')
      }
    }, tickInterval)
  }
  stop() {
    this.state = 'stopped'
  }
}

class CustomNode extends EventEmitter {
  constructor() {
    super()
    // setting initial props of renderer node
    this.w = 0
    this.x = 0
    this.h = 0
    this.y = 0

    // setting children to empty []
    this.children = []

    const loadedTimeout = setTimeout(() => {
      this.emit('loaded', this, { type: '', dimensions: { w: 100, h: 100 } })
      clearTimeout(loadedTimeout)
    }, 0)
  }

  animate(props, transObj) {
    const animationEmitter = new CustomAnimator(this, props, transObj)
    return animationEmitter
  }

  destroy() {}
  fail() {
    this.emit('failed')
  }

  addChildren(el) {
    this.children.push(el)
  }
}

for (const direction of ['horizontal', 'vertical']) {
  test(`Element - ${direction} layout ignores renderer z-index order`, (assert) => {
    assert.capture(renderer, 'createNode', () => new CustomNode())
    const layout = createLayoutElement(direction, 10, () => {})
    const first = element({ parent: layout }, {})
    const hidden = element({ parent: layout }, {})
    const last = element({ parent: layout }, {})
    registerLayoutChildren(layout, first, hidden, last)
    first.set('w', 100)
    first.set('h', 100)
    hidden.set('w', 300)
    hidden.set('h', 300)
    hidden.set('show', false)
    last.set('w', 50)
    last.set('h', 50)
    layout.set('align-items', 'center')
    const position = direction === 'horizontal' ? 'x' : 'y'
    const dimension = direction === 'horizontal' ? 'w' : 'h'
    const crossPosition = direction === 'horizontal' ? 'y' : 'x'

    for (const focused of [first, last, first]) {
      for (const child of [first, hidden, last]) {
        child.set('z', child === focused ? 1 : 0)
      }
      // Simulate the renderer's in-place draw-order sort after focus changes.
      layout.node.children.sort((a, b) => a.zIndex - b.zIndex)
      layout.triggerLayout(layout.props)
      assert.equal(first.node[position], 0, 'First visible item keeps its position')
      assert.equal(last.node[position], 110, 'Gap and hidden-item exclusion stay correct')
      assert.equal(layout.node[dimension], 160, 'Container size stays correct')
      assert.equal(last.node[crossPosition], 50, 'Cross-axis alignment stays correct')
      assert.equal(layout.node.children.at(-1), focused.node, 'Draw order is preserved')
    }
    assert.end()
  })
}

test('Element - Destroying Layout children re-layouts once per tick', async (assert) => {
  assert.capture(renderer, 'createNode', () => new CustomNode())
  const layout = createLayoutElement('horizontal', 10, () => {})
  const kids = []
  for (let i = 0; i < 5; i++) {
    const kid = element({ parent: layout }, {})
    registerLayoutChildren(layout, kid)
    kid.set('w', 10)
    kids.push(kid)
  }
  const relayout = sinon.spy(layout, 'triggerLayout')

  for (let i = 0; i < 4; i++) kids[i].destroy()
  assert.equal(relayout.callCount, 0, 'Removal does not re-layout synchronously')
  await Promise.resolve()
  assert.equal(relayout.callCount, 1, 'Removing 4 children re-layouts once')
  assert.equal(kids[4].node.x, 0, 'Remaining child moves into the gap')

  kids[4].destroy()
  layout.destroy()
  await Promise.resolve()
  assert.equal(relayout.callCount, 1, 'No re-layout runs after the Layout is destroyed')
  assert.end()
})

function createElement(props = {}) {
  const el = element({ parent: { node: { w: 1920, h: 1080 } } }, {})
  const data = {
    parent: {
      node: new EventEmitter(),
    },
  }
  if (Object.keys(props).length !== 0) {
    const propsKeys = Object.keys(props.props)
    for (let i = 0; i < propsKeys.length; i++) {
      data[propsKeys[i]] = props.props[propsKeys[i]]
    }
  }

  el.populate(data)
  return el
}

function createLayoutElement(direction, gap, layoutUpdateSpy) {
  const comp = {
    [symbols.getChildren]() {
      throw new Error('Layout must not scan component children')
    },
  }
  const grandParent = element({ parent: new EventEmitter(), props: {} }, {})
  const layoutEl = element({ parent: grandParent }, comp)
  layoutEl.populate({ __layout: true, direction: direction, gap: gap, '@updated': layoutUpdateSpy })
  return layoutEl
}

/** Populate children and link the mock renderer nodes. */
function registerLayoutChildren(layoutEl, ...kids) {
  for (let i = 0; i < kids.length; i++) {
    const k = kids[i]
    k.populate({ parent: layoutEl })
    layoutEl.node.children.push(k.node)
    k.node.parent = layoutEl.node
  }
}

test('Element - Layout tracks insertion, reparenting and removal without component scans', async (assert) => {
  assert.capture(renderer, 'createNode', () => new CustomNode())
  const firstLayout = createLayoutElement('horizontal', 10, () => {})
  const secondLayout = createLayoutElement('horizontal', 10, () => {})
  const first = element({ parent: firstLayout }, {})
  const second = element({ parent: firstLayout }, {})
  registerLayoutChildren(firstLayout, first, second)
  first.set('w', 100)
  second.set('w', 50)

  // Neither component-child buckets nor their integer-key enumeration determine layout order.
  firstLayout.component[symbols.children] = [{ 20: first, 10: second }]
  firstLayout.triggerLayout(firstLayout.props)
  assert.equal(second.node.x, 110, 'Insertion order survives integer-keyed child buckets')

  second.set('parent', secondLayout)
  assert.equal(firstLayout.node.w, 100, 'Moving a child updates the old layout')
  assert.equal(second.node.x, 0, 'Moving a child registers it with the new layout')
  second.set('w', 70)
  assert.equal(secondLayout.node.w, 70, 'Resizing updates the new layout')
  assert.equal(firstLayout.node.w, 100, 'Resizing does not update the previous layout')

  second.set('parent', secondLayout)
  secondLayout.triggerLayout(secondLayout.props)
  assert.equal(secondLayout.node.w, 70, 'Setting the same parent does not duplicate membership')

  const third = element({ parent: firstLayout }, {})
  registerLayoutChildren(firstLayout, third)
  third.set('w', 25)
  first.destroy()
  await Promise.resolve() // removal re-layout is batched in a microtask
  assert.equal(third.node.x, 0, 'Removing a child closes the gap')
  assert.equal(firstLayout.node.w, 25, 'Removing a child updates container dimensions')

  third.set('parent', { node: new CustomNode() })
  assert.equal(firstLayout.layoutChildren.length, 0, 'Moving out of Layout removes membership')
  secondLayout.destroy()
  assert.doesNotThrow(() => second.destroy(), 'Child teardown tolerates a destroyed layout')
  assert.end()
})

test('Element - Moving into Layout tracks asynchronous loads without accumulating listeners', (assert) => {
  assert.capture(renderer, 'createNode', () => new CustomNode())
  const layout = createLayoutElement('horizontal', 10, () => {})
  const outside = { node: new CustomNode(), props: {} }
  const child = element({ parent: outside }, {})
  child.populate({ w: 50 })
  const initialListeners = child.node.listenerCount('loaded')

  for (let i = 0; i < 3; i++) {
    child.set('parent', layout)
    assert.equal(
      child.node.listenerCount('loaded'),
      initialListeners + 1,
      'Layout adds one load listener'
    )
    child.node.w = 100 + i
    child.node.emit('loaded')
    assert.equal(layout.node.w, 100 + i, 'Asynchronous loads update the current layout')
    child.set('parent', outside)
    assert.equal(
      child.node.listenerCount('loaded'),
      initialListeners,
      'Leaving Layout removes the listener'
    )
  }
  child.destroy()
  assert.end()
})

test('Element - Layout follows textCalculated events when text is reparented', (assert) => {
  assert.capture(renderer, 'createNode', () => new CustomNode())
  assert.capture(renderer, 'createTextNode', () => new CustomNode())
  const layout = createLayoutElement('horizontal', 10, () => {})
  const outside = { node: new CustomNode(), props: {} }
  const child = element({ parent: layout }, {})
  child.populate({ __textnode: true })

  assert.equal(
    child.node.listenerCount('textCalculated'),
    1,
    'Text listens for calculated dimensions'
  )
  child.node.w = 100
  child.node.h = 50
  child.node.emit('textCalculated')
  assert.equal(layout.node.w, 100, 'Calculated text dimensions update Layout')
  child.set('parent', outside)
  assert.equal(
    child.node.listenerCount('textCalculated'),
    0,
    'Leaving Layout removes the text listener'
  )
  child.set('parent', layout)
  assert.equal(
    child.node.listenerCount('textCalculated'),
    1,
    'Rejoining Layout restores one text listener'
  )
  const node = child.node
  child.destroy()
  assert.equal(node.listenerCount('textCalculated'), 0, 'Destroy removes the text listener')
  assert.end()
})

test('Element - Nested Layout propagates dimensions without component scans', (assert) => {
  assert.capture(renderer, 'createNode', (props) => Object.assign(new CustomNode(), props))
  const outer = createLayoutElement('vertical', 10, () => {})
  const inner = element({ parent: outer }, {})
  inner.populate({ __layout: true, direction: 'horizontal', gap: 5 })
  const child = element({ parent: inner }, {})
  child.populate({ w: 100, h: 50 })
  assert.equal(inner.node.w, 100, 'Inner layout sizes to its child')
  assert.equal(outer.node.w, 100, 'Width propagates to the outer layout')
  assert.equal(outer.node.h, 50, 'Height propagates to the outer layout')
  child.set('w', 150)
  assert.equal(outer.node.w, 150, 'Resizing propagates through nested layouts')
  assert.end()
})

// Test for lines 522-524: isSlot symbol handling
test('Element - Set isSlot symbol', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = element({ parent: { node: { w: 1920, h: 1080 } } }, {})
  const props = {}
  props[symbols.isSlot] = true
  el.populate({ parent: { node: new EventEmitter() }, ...props })
  assert.equal(el[symbols.isSlot], true, 'isSlot should be set')
  assert.end()
})

// Tests for lines 544-546: ElementShader creation
test('Element - ElementShader with shadow', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = element({ parent: { node: { w: 1920, h: 1080 } } }, {})
  el.populate({ parent: { node: new EventEmitter() }, shadow: { blur: 10 } })
  assert.equal(el.props.elementShader, true, 'elementShader should be true')
  assert.end()
})

test('Element - ElementShader with rounded', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = element({ parent: { node: { w: 1920, h: 1080 } } }, {})
  el.populate({ parent: { node: new EventEmitter() }, rounded: 10 })
  assert.equal(el.props.elementShader, true, 'elementShader should be true')
  assert.end()
})

test('Element - Update rounded with array sets radius', (assert) => {
  const shaderProps = { radius: 0 }
  const mockNode = Object.assign(new EventEmitter(), {
    props: { shader: { props: shaderProps } },
  })
  assert.capture(renderer, 'createNode', () => mockNode)
  const el = element({ parent: { node: { w: 1920, h: 1080 } } }, {})
  el.populate({ parent: { node: new EventEmitter() }, rounded: 10 })
  el.set('rounded', [40, 40, 10, 10])
  assert.deepEqual(
    el.node.props['shader'].props.radius,
    [40, 40, 10, 10],
    'radius should be updated to the new array'
  )
  assert.notOk(
    Array.isArray(el.node.props['shader'].props),
    'shader props should remain an object, not be replaced by the array'
  )
  assert.end()
})

test('Element - ElementShader with border', (assert) => {
  assert.capture(renderer, 'createNode', () => new EventEmitter())
  const el = element({ parent: { node: { w: 1920, h: 1080 } } }, {})
  el.populate({ parent: { node: new EventEmitter() }, border: { width: 2 } })
  assert.equal(el.props.elementShader, true, 'elementShader should be true')
  assert.end()
})

// Test for line 620: Multiple properties without transitions
test('Element - Set mount with object (multiple props)', (assert) => {
  assert.capture(renderer, 'createNode', () => new CustomNode())
  const el = createElement()
  el.set('mount', { x: 0.5, y: 0.75 })
  assert.equal(el.node['mountX'], 0.5, 'mountX should be set')
  assert.equal(el.node['mountY'], 0.75, 'mountY should be set')
  assert.end()
})

// Test for lines 683-686: Transition with layout parent
test('Element - Transition with layout parent', (assert) => {
  assert.capture(renderer, 'createNode', () => new CustomNode())
  const layoutSpy = sinon.spy()
  const layoutEl = createLayoutElement('horizontal', 10, layoutSpy)
  const childEl = element({ parent: layoutEl }, {})
  childEl.populate({ parent: layoutEl })
  layoutEl.node.children.push(childEl.node)
  childEl.set('w', { transition: { value: 100, duration: 50 } })
  setTimeout(() => {
    assert.ok(layoutSpy.callCount > 0, 'Layout should be triggered on ticks')
    assert.end()
  }, 80)
})

// Tests for lines 691-692, 697-702: Progress callback and transition end
test('Element - Transition progress callback', (assert) => {
  assert.capture(renderer, 'createNode', () => new CustomNode())
  const el = createElement()
  const progressSpy = sinon.spy()
  el.set('w', { transition: { value: 100, duration: 50, progress: progressSpy } })
  setTimeout(() => {
    assert.ok(progressSpy.callCount >= 1, 'Progress should be called at least once')
    assert.end()
  }, 100)
})

test('Element - Transition callbacks do not run after destroy', (assert) => {
  assert.capture(renderer, 'createNode', () => new CustomNode())
  const el = createElement()
  const endSpy = sinon.spy()
  el.set('w', { transition: { value: 100, duration: 100, end: endSpy } })
  setTimeout(() => {
    el.destroy()
  }, 20)
  setTimeout(() => {
    assert.notOk(endSpy.called, 'End should not be called')
    assert.end()
  }, 200)
})

test('Element - Transition canceled', (assert) => {
  assert.capture(renderer, 'createNode', () => new CustomNode())
  const el = createElement()
  const endSpy = sinon.spy()
  el.set('w', { transition: { value: 100, duration: 2000, end: endSpy } })
  setTimeout(() => {
    el.set('w', { transition: { value: 200, duration: 30 } })
  }, 20)
  setTimeout(() => {
    assert.notOk(endSpy.called, 'Canceled end should not be called')
    assert.end()
  }, 150)
})

// Additional tests for text properties to increase coverage
test('Element - Set font property', (assert) => {
  assert.capture(renderer, 'createTextNode', () => new EventEmitter())
  const el = createElement({ props: { __textnode: true } })
  el.set('font', 'Arial')
  assert.equal(el.node['fontFamily'], 'Arial', 'font should set fontFamily')
  assert.end()
})

test('Element - Set size property', (assert) => {
  assert.capture(renderer, 'createTextNode', () => new EventEmitter())
  const el = createElement({ props: { __textnode: true } })
  el.set('size', 24)
  assert.equal(el.node['fontSize'], 24, 'size should set fontSize')
  assert.end()
})

test('Element - Set maxwidth property', (assert) => {
  assert.capture(renderer, 'createTextNode', () => new EventEmitter())
  const el = createElement({ props: { __textnode: true } })
  el.set('maxwidth', 500)
  assert.equal(el.node['maxWidth'], 500, 'maxwidth should set maxWidth')
  assert.equal(el.node['contain'], 'width', 'maxwidth should set contain')
  assert.end()
})

test('Element - ElementShader assignment (line 544)', (assert) => {
  const create = assert.capture(renderer, 'createNode', () => new EventEmitter())
  const shaderCapture = assert.capture(shaders, 'createElementShader', () => ({ type: 'shader' }))
  const el = element({ parent: { node: { w: 1920, h: 1080 } } }, {})
  el.populate({ parent: { node: new EventEmitter() }, shadow: { blur: 5 } })
  assert.ok(shaderCapture()[0], 'createElementShader should be called')
  assert.equal(el.props.elementShader, true, 'elementShader should be set to true')
  assert.equal(create()[0].args[0].shader.type, 'shader', 'shader is passed to the renderer')
  assert.end()
})

test('Element - Multiple properties loop with transition (line 620)', (assert) => {
  assert.capture(renderer, 'createNode', () => new CustomNode())
  const el = createElement()
  el.set('mount', { x: { transition: { value: 0.5, duration: 50 } }, y: 0.75 })
  setTimeout(() => {
    assert.ok(el.node['mountX'] !== undefined, 'mountX should be set')
    assert.equal(el.node['mountY'], 0.75, 'mountY should be set')
    assert.end()
  }, 100)
})

test('Element - Set maxheight property', (assert) => {
  assert.capture(renderer, 'createTextNode', () => new EventEmitter())
  const el = createElement({ props: { __textnode: true } })
  el.set('maxheight', 300)
  assert.equal(el.node['contain'], 'height', 'maxheight should set contain to height')
  assert.end()
})

test('Element - skips native sprite sync when image, map, and frame are unchanged', (assert) => {
  let createTextureCalls = 0
  assert.capture(testRenderer, 'createTexture', (type) => {
    createTextureCalls++
    return { type, off: () => {}, on: () => {} }
  })
  assert.capture(testRenderer, 'createNode', () => Object.assign(new EventEmitter(), {}))
  const map = { frames: { 0: { x: 0, y: 0, w: 10, h: 10 } } }
  const el = createNativeSpriteElement({ image: 'a.png', map, frame: 0 })
  createTextureCalls = 0
  el._syncNativeSprite()
  el._syncNativeSprite()
  assert.equal(
    createTextureCalls,
    0,
    'texture work should be skipped when sprite inputs are unchanged'
  )
  assert.end()
})

test('Element - does not schedule sprite sync when setting the same frame', (assert) => {
  assert.capture(testRenderer, 'createTexture', (type) => ({
    type,
    off: () => {},
    on: () => {},
  }))
  assert.capture(testRenderer, 'createNode', () => Object.assign(new EventEmitter(), {}))
  const map = { frames: { 0: { x: 0, y: 0, w: 10, h: 10 } } }
  const el = createNativeSpriteElement({ image: 'a.png', map, frame: 0 })
  let scheduleCalls = 0
  const origSchedule = el._scheduleNativeSpriteSync
  el._scheduleNativeSpriteSync = function () {
    scheduleCalls++
    return origSchedule.call(this)
  }
  el.set('frame', 0)
  assert.equal(scheduleCalls, 0, 'same frame value should not schedule a sync')
  assert.end()
})

test('Element - coalesces native sprite syncs in one tick', (assert) => {
  assert.capture(testRenderer, 'createTexture', (type) => ({
    type,
    off: () => {},
    on: () => {},
  }))
  assert.capture(testRenderer, 'createNode', () => Object.assign(new EventEmitter(), {}))
  const map = {
    frames: { 0: { x: 0, y: 0, w: 10, h: 10 }, 1: { x: 1, y: 0, w: 10, h: 10 } },
  }
  const el = createNativeSpriteElement({ image: 'a.png', map, frame: 0 })
  let syncCalls = 0
  const origSync = el._syncNativeSprite
  el._syncNativeSprite = function () {
    syncCalls++
    return origSync.call(this)
  }
  syncCalls = 0
  el.set('frame', 1)
  el.set('image', 'b.png')
  el.set('frame', 0)
  queueMicrotask(() => {
    assert.equal(syncCalls, 1, 'multiple sprite prop sets in one tick should sync once')
    assert.end()
  })
})

test('Element - repeat native sprite sync does not call set(texture) again', (assert) => {
  assert.capture(testRenderer, 'createTexture', (type) => ({
    type,
    off: () => {},
    on: () => {},
  }))
  assert.capture(testRenderer, 'createNode', () => Object.assign(new EventEmitter(), {}))
  const map = { frames: { 0: { x: 0, y: 0, w: 10, h: 10 } } }
  const el = createNativeSpriteElement({ image: 'a.png', map, frame: 0 })
  let setTextureCalls = 0
  const origSet = el.set
  el.set = function (prop, value) {
    if (prop === 'texture') setTextureCalls++
    return origSet.call(this, prop, value)
  }
  setTextureCalls = 0
  el._syncNativeSprite()
  assert.equal(setTextureCalls, 0, 'unchanged sprite state should not set texture on node again')
  assert.end()
})

test('Element - frame-only change does not rebind image load listeners', (assert) => {
  const imgTex = {
    onCalls: 0,
    offCalls: 0,
    on() {
      this.onCalls++
    },
    off() {
      this.offCalls++
    },
  }
  let subId = 0
  assert.capture(testRenderer, 'createTexture', (type) => {
    if (type === 'ImageTexture') return imgTex
    if (type === 'SubTexture') return { id: ++subId }
    return {}
  })
  assert.capture(testRenderer, 'createNode', () => Object.assign(new EventEmitter(), {}))
  const map = {
    frames: { 0: { x: 0, y: 0, w: 10, h: 10 }, 1: { x: 1, y: 0, w: 10, h: 10 } },
  }
  const el = createNativeSpriteElement({
    image: 'a.png',
    map,
    frame: 0,
    '@loaded': () => {},
  })
  assert.ok(imgTex.onCalls > 0, 'listeners should bind on initial image sync')
  imgTex.onCalls = 0
  imgTex.offCalls = 0
  el.set('frame', 1)
  queueMicrotask(() => {
    assert.equal(imgTex.onCalls, 0, 'frame-only change should not call on() again')
    assert.equal(imgTex.offCalls, 0, 'frame-only change should not call off()')
    assert.end()
  })
})

test('Element - destroy clears native sprite state', (assert) => {
  assert.capture(testRenderer, 'createTexture', (type) => ({
    type,
    off: () => {},
    on: () => {},
  }))
  assert.capture(testRenderer, 'createNode', () =>
    Object.assign(new EventEmitter(), { destroy() {} })
  )
  const el = createNativeSpriteElement({
    image: 'a.png',
    map: { frames: { 0: { x: 0, y: 0, w: 10, h: 10 } } },
    frame: 0,
    '@loaded': () => {},
  })
  el.destroy()
  assert.equal(el._spriteState, null, 'sprite state should be cleared on destroy')
  assert.end()
})

test('Element - holder identity is independent of interactivity', (assert) => {
  const create = assert.capture(renderer, 'createNode', () => new EventEmitter())
  for (const interactive of [true, false]) {
    const el = element({ parent: { node: { w: 1920, h: 1080 } } }, {})
    el.populate({ parent: { node: new EventEmitter() }, holder: true, interactive })
    assert.equal(el.props.holder, true, 'element remains a holder')
    assert.equal(
      create().at(-1).args[0].interactive,
      interactive,
      'renderer receives explicit interactivity'
    )
  }
  assert.end()
})
