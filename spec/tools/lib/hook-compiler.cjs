'use strict';
// Restricted JavaScript-subset compiler front-end for hook programs.
// Accepts only statically typed scalar/vector/draw statements, constant-bound
// for-loops (unrolled), and helper functions (inlined). Anything outside the
// subset fails closed with a source location diagnostic.
const crypto = require('node:crypto');
const ir = require('./hook-ir.cjs');

class HookCompileError extends Error {
    constructor(message, loc, code = 'hook_compile_error') {
        super(loc ? `${message} at ${loc.line}:${loc.col}` : message);
        this.code = code;
        this.loc = loc || null;
    }
}

const KEYWORDS = new Set(['function', 'const', 'let', 'return', 'if', 'else', 'for', 'true', 'false',
    'while', 'do', 'switch', 'try', 'var', 'class', 'new']);
const PUNCT = ['===', '!==', '=>', '==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=',
    '{', '}', '(', ')', '[', ']', ';', ',', '.', '=', '<', '>', '+', '-', '*', '/', '%', '!', '?', ':'];

function tokenize(source) {
    const src = String(source).replace(/\r\n?/g, '\n');
    const tokens = [];
    let i = 0, line = 1, col = 1;
    const adv = n => { for (let k = 0; k < n; k++) { if (src[i] === '\n') { line++; col = 1; } else col++; i++; } };
    while (i < src.length) {
        const ch = src[i];
        if (ch === ' ' || ch === '\t' || ch === '\n') { adv(1); continue; }
        if (ch === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') adv(1); continue; }
        if (ch === '/' && src[i + 1] === '*') {
            adv(2);
            while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) adv(1);
            if (i >= src.length) throw new HookCompileError('unterminated block comment', { line, col });
            adv(2); continue;
        }
        const loc = { line, col };
        if (/[A-Za-z_$]/.test(ch)) {
            let start = i;
            while (i < src.length && /[A-Za-z0-9_$]/.test(src[i])) adv(1);
            const word = src.slice(start, i);
            tokens.push({ kind: KEYWORDS.has(word) ? 'kw' : 'id', value: word, loc });
            continue;
        }
        if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] || ''))) {
            let start = i;
            if (ch === '0' && /[xX]/.test(src[i + 1] || '')) {
                adv(2);
                while (/[0-9a-fA-F]/.test(src[i] || '')) adv(1);
            } else {
                while (/[0-9]/.test(src[i] || '')) adv(1);
                if (src[i] === '.') { adv(1); while (/[0-9]/.test(src[i] || '')) adv(1); }
                if (/[eE]/.test(src[i] || '')) {
                    adv(1);
                    if (/[+-]/.test(src[i] || '')) adv(1);
                    while (/[0-9]/.test(src[i] || '')) adv(1);
                }
            }
            const raw = src.slice(start, i);
            const num = Number(raw);
            if (!Number.isFinite(num)) throw new HookCompileError(`invalid number ${raw}`, loc);
            tokens.push({ kind: 'num', value: num, loc });
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') {
            const quote = ch; adv(1);
            let text = '';
            while (i < src.length && src[i] !== quote) {
                if (src[i] === '\\') {
                    adv(1);
                    const esc = src[i];
                    if (esc === 'n') text += '\n'; else if (esc === 't') text += '\t'; else text += esc;
                    adv(1);
                } else { text += src[i]; adv(1); }
            }
            if (i >= src.length) throw new HookCompileError('unterminated string', loc);
            adv(1);
            tokens.push({ kind: 'str', value: text, loc });
            continue;
        }
        const p = PUNCT.find(s => src.startsWith(s, i));
        if (!p) throw new HookCompileError(`unexpected character '${ch}'`, loc);
        adv(p.length);
        tokens.push({ kind: 'punc', value: p, loc });
    }
    tokens.push({ kind: 'eof', value: '<eof>', loc: { line, col } });
    return tokens;
}

class Parser {
    constructor(tokens) { this.t = tokens; this.i = 0; }
    peek(k = 0) { return this.t[Math.min(this.i + k, this.t.length - 1)]; }
    at(value) { const tok = this.peek(); return (tok.kind === 'punc' || tok.kind === 'kw') && tok.value === value; }
    eat(value) {
        if (!this.at(value)) throw new HookCompileError(`expected '${value}', got '${this.peek().value}'`, this.peek().loc);
        return this.t[this.i++];
    }
    eatId() {
        const tok = this.peek();
        if (tok.kind !== 'id') throw new HookCompileError(`expected identifier, got '${tok.value}'`, tok.loc);
        this.i++; return tok;
    }
    parseProgram() {
        const functions = [];
        while (this.peek().kind !== 'eof') functions.push(this.parseFunction());
        if (!functions.length) throw new HookCompileError('no functions found', this.peek().loc);
        return functions;
    }
    parseFunction() {
        const start = this.eat('function');
        const name = this.eatId().value;
        this.eat('(');
        const params = [];
        if (!this.at(')')) {
            while (true) {
                params.push(this.eatId().value);
                if (this.at(',')) { this.eat(','); continue; }
                break;
            }
        }
        this.eat(')');
        const body = this.parseBlock();
        return { type: 'Function', name, params, body, loc: start.loc };
    }
    parseBlock() {
        const start = this.eat('{');
        const body = [];
        while (!this.at('}')) {
            if (this.peek().kind === 'eof') throw new HookCompileError('unterminated block', start.loc);
            body.push(this.parseStatement());
        }
        this.eat('}');
        return { type: 'Block', body, loc: start.loc };
    }
    parseStatement() {
        const tok = this.peek();
        if (this.at('{')) return this.parseBlock();
        if (this.at('const') || this.at('let')) return this.parseVarDecl();
        if (this.at('return')) {
            const rt = this.eat('return');
            if (this.at(';')) { this.eat(';'); return { type: 'Return', value: null, loc: rt.loc }; }
            const value = this.parseExpression();
            this.eat(';');
            return { type: 'Return', value, loc: rt.loc };
        }
        if (this.at('if')) {
            const it = this.eat('if');
            this.eat('('); const test = this.parseExpression(); this.eat(')');
            const cons = this.parseStatement();
            let alt = null;
            if (this.at('else')) { this.eat('else'); alt = this.parseStatement(); }
            return { type: 'If', test, cons, alt, loc: it.loc };
        }
        if (this.at('for')) return this.parseFor();
        if (this.at(';')) { this.eat(';'); return { type: 'Empty', loc: tok.loc }; }
        if (this.at('while') || this.at('do') || this.at('switch') || this.at('try') || this.at('var') || this.at('class') || this.at('new')) {
            throw new HookCompileError(`unsupported statement '${tok.value}' in restricted JS subset`, tok.loc, 'unsupported_syntax');
        }
        return this.parseExprStatement();
    }
    parseVarDecl() {
        const kw = this.at('const') ? this.eat('const') : this.eat('let');
        const name = this.eatId().value;
        this.eat('=');
        const init = this.parseExpression();
        this.eat(';');
        return { type: 'VarDecl', kind: kw.value, name, init, loc: kw.loc };
    }
    parseFor() {
        const ft = this.eat('for');
        this.eat('(');
        if (!this.at('let') && !this.at('const')) {
            throw new HookCompileError('for-loop must start with const-bound let i = <number>', this.peek().loc, 'unbounded_loop');
        }
        const declTok = this.t[this.i++];
        const name = this.eatId().value;
        this.eat('=');
        const initExpr = this.parseExpression();
        this.eat(';');
        const cond = this.parseExpression();
        this.eat(';');
        let update;
        const utok = this.peek();
        if (utok.kind === 'id' && this.peek(1).value === '++') {
            update = { type: 'Update', name: utok.value, op: '++', loc: utok.loc };
            this.i += 2;
        } else if (utok.kind === 'id' && this.peek(1).value === '--') {
            update = { type: 'Update', name: utok.value, op: '--', loc: utok.loc };
            this.i += 2;
        } else {
            const lhs = this.parseExpression();
            this.eat('=');
            const rhs = this.parseExpression();
            if (lhs.type !== 'Identifier') throw new HookCompileError('invalid for-loop update', utok.loc, 'unbounded_loop');
            update = { type: 'Assign', target: lhs, value: rhs, loc: utok.loc };
        }
        this.eat(')');
        const body = this.parseStatement();
        void declTok;
        return { type: 'For', name, init: initExpr, cond, update, body, loc: ft.loc };
    }
    parseExprStatement() {
        const start = this.peek();
        // Pattern: [ident | member] = expr ;  or ident ++ ;
        if (start.kind === 'id' && ((this.peek(1).kind === 'punc' && this.peek(1).value === '=') ||
            (this.peek(1).kind === 'punc' && (this.peek(1).value === '++' || this.peek(1).value === '--')))) {
            const idTok = this.t[this.i++];
            const opTok = this.t[this.i++];
            if (opTok.value === '++' || opTok.value === '--') {
                this.eat(';');
                return { type: 'Update', name: idTok.value, op: opTok.value, loc: start.loc };
            }
            const value = this.parseExpression();
            this.eat(';');
            return { type: 'Assign', target: { type: 'Identifier', name: idTok.value, loc: idTok.loc }, value, loc: start.loc };
        }
        // Member assignment: save index and scan back? Parse expression first; if followed by '=' it's assignment target.
        const expr = this.parseExpression();
        if (this.at('=')) {
            this.eat('=');
            const value = this.parseExpression();
            this.eat(';');
            if (expr.type !== 'Member') throw new HookCompileError('invalid assignment target', start.loc);
            return { type: 'Assign', target: expr, value, loc: start.loc };
        }
        this.eat(';');
        return { type: 'ExprStmt', expr, loc: start.loc };
    }
    parseExpression() { return this.parseTernary(); }
    parseTernary() {
        let test = this.parseOr();
        if (this.at('?')) {
            const q = this.eat('?');
            const cons = this.parseExpression();
            this.eat(':');
            const alt = this.parseExpression();
            test = { type: 'Ternary', test, cons, alt, loc: q.loc };
        }
        return test;
    }
    parseOr() {
        let left = this.parseAnd();
        while (this.at('||')) { const op = this.eat('||'); const right = this.parseAnd(); left = { type: 'Logical', op: op.value, left, right, loc: op.loc }; }
        return left;
    }
    parseAnd() {
        let left = this.parseEquality();
        while (this.at('&&')) { const op = this.eat('&&'); const right = this.parseEquality(); left = { type: 'Logical', op: op.value, left, right, loc: op.loc }; }
        return left;
    }
    parseEquality() {
        let left = this.parseRelational();
        while (this.at('==') || this.at('!=') || this.at('===') || this.at('!==')) {
            const op = this.t[this.i++];
            if (op.value === '===' || op.value === '!==') throw new HookCompileError('strict equality is not part of the hook subset', op.loc, 'unsupported_syntax');
            const right = this.parseRelational();
            left = { type: 'Binary', op: op.value, left, right, loc: op.loc };
        }
        return left;
    }
    parseRelational() {
        let left = this.parseAdditive();
        while (this.at('<') || this.at('<=') || this.at('>') || this.at('>=')) {
            const op = this.t[this.i++];
            const right = this.parseAdditive();
            left = { type: 'Binary', op: op.value, left, right, loc: op.loc };
        }
        return left;
    }
    parseAdditive() {
        let left = this.parseMultiplicative();
        while (this.at('+') || this.at('-')) {
            const op = this.t[this.i++];
            const right = this.parseMultiplicative();
            left = { type: 'Binary', op: op.value, left, right, loc: op.loc };
        }
        return left;
    }
    parseMultiplicative() {
        let left = this.parseUnary();
        while (this.at('*') || this.at('/') || this.at('%')) {
            const op = this.t[this.i++];
            const right = this.parseUnary();
            left = { type: 'Binary', op: op.value, left, right, loc: op.loc };
        }
        return left;
    }
    parseUnary() {
        if (this.at('!') || this.at('-') || this.at('+')) {
            const op = this.t[this.i++];
            return { type: 'Unary', op: op.value, arg: this.parseUnary(), loc: op.loc };
        }
        return this.parsePostfix();
    }
    parsePostfix() {
        let expr = this.parsePrimary();
        while (true) {
            if (this.at('.')) {
                const dot = this.eat('.');
                const prop = this.peek();
                if (prop.kind !== 'id' && prop.kind !== 'kw') throw new HookCompileError('expected property name', prop.loc);
                this.i++;
                expr = { type: 'Member', object: expr, property: prop.value, loc: dot.loc };
            } else if (this.at('(')) {
                const lp = this.eat('(');
                const args = [];
                if (!this.at(')')) {
                    while (true) {
                        args.push(this.parseExpression());
                        if (this.at(',')) { this.eat(','); continue; }
                        break;
                    }
                }
                this.eat(')');
                expr = { type: 'Call', callee: expr, args, loc: lp.loc };
            } else break;
        }
        return expr;
    }
    parsePrimary() {
        const tok = this.peek();
        if (tok.kind === 'num') { this.i++; return { type: 'Number', value: tok.value, loc: tok.loc }; }
        if (tok.kind === 'str') { this.i++; return { type: 'String', value: tok.value, loc: tok.loc }; }
        if (tok.kind === 'id') { this.i++; return { type: 'Identifier', name: tok.value, loc: tok.loc }; }
        if (this.at('true') || this.at('false')) { this.i++; return { type: 'Bool', value: tok.value === 'true', loc: tok.loc }; }
        if (this.at('(')) {
            this.eat('(');
            const e = this.parseExpression();
            this.eat(')');
            return e;
        }
        if (this.at('[')) throw new HookCompileError('array literals / heap allocation are not allowed in hook programs', tok.loc, 'unsupported_syntax');
        if (this.at('function') || this.at('=>')) throw new HookCompileError('closures are not allowed in hook programs', tok.loc, 'unsupported_syntax');
        throw new HookCompileError(`unsupported expression token '${tok.value}'`, tok.loc, 'unsupported_syntax');
    }
}

const GLOBALS = new Set(['ctx', 'rig', 'pose', 'g', 'api', 'coat']);
const GLOBAL_TYPES = { ctx: 'CTX', rig: 'RIG', pose: 'POSE', g: 'GEO', api: 'API', coat: 'COAT' };
const VALUE_TYPES = new Set(['N', 'V', 'B', 'C', 'G']);
const BINARY_OPS = { '+': 'ADD', '-': 'SUB', '*': 'MUL', '/': 'DIV', '%': 'MOD', '<': 'LT', '<=': 'LE', '>': 'GT', '>=': 'GE', '==': 'EQ', '!=': 'NE' };
const COMPARE_OPS = new Set(['<', '<=', '>', '>=', '==', '!=']);
const MATH_OPS = {
    sin: ['SIN', 1], cos: ['COS', 1], abs: ['ABS', 1], sqrt: ['SQRT', 1], floor: ['FLOOR', 1],
    round: ['ROUND', 1], min: ['MIN', 2], max: ['MAX', 2], atan2: ['ATAN2', 2],
};
const GEO_CALLS = {
    project: ['GEO_PROJECT', ['V'], 'V'],
    smooth: ['GEO_SMOOTH', ['N', 'N', 'N'], 'N'],
    depthAt: ['GEO_DEPTH_AT', ['N', 'N', 'N'], 'N'],
    back: ['GEO_BACK', [], 'V'],
    spine: ['GEO_SPINE', ['N'], 'V'],
    hp: ['GEO_HP', ['N', 'N', 'N'], 'V'],
    add: ['VEC_ADD', ['V', 'V'], 'V'],
    sub: ['VEC_SUB', ['V', 'V'], 'V'],
    dot: ['VEC_DOT', ['V', 'V'], 'N'],
    cross: ['VEC_CROSS', ['V', 'V'], 'V'],
    len: ['VEC_LEN', ['V'], 'N'],
    nrm: ['VEC_NRM', ['V'], 'V'],
    lerpV: ['VEC_LERP', ['V', 'V', 'N'], 'V'],
    v: ['MAKE_VEC', ['N', 'N', 'N'], 'V'],
};
const DRAW_CALLS = {
    save: ['SAVE', []], restore: ['RESTORE', []], beginPath: ['BEGIN_PATH', []], closePath: ['CLOSE_PATH', []],
    fill: ['FILL', []], stroke: ['STROKE', []], clip: ['CLIP', []],
    moveTo: ['MOVE_TO', ['N', 'N']], lineTo: ['LINE_TO', ['N', 'N']],
    quadraticCurveTo: ['QUAD_TO', ['N', 'N', 'N', 'N']],
    arc: ['ARC', ['N', 'N', 'N', 'N', 'N']],
    fillRect: ['FILL_RECT', ['N', 'N', 'N', 'N']],
    createLinearGradient: ['GRAD_LINEAR', ['N', 'N', 'N', 'N'], 'G'],
    createRadialGradient: ['GRAD_RADIAL', ['N', 'N', 'N', 'N', 'N', 'N'], 'G'],
};
const INPUT_ALIASES = {
    'g.DIM.tailN': 'g.DIM_tailN', 'g.DIM.tailLen': 'g.DIM_tailLen', 'g.DIM.tailR0': 'g.DIM_tailR0',
    'g.DIM.tailR1': 'g.DIM_tailR1', 'g.DIM.skullX': 'g.DIM_skullX', 'g.DIM.skullY': 'g.DIM_skullY',
    'g.DIM.skullZ': 'g.DIM_skullZ',
};

class Compiler {
    constructor(functions, opts = {}) {
        this.functions = new Map();
        for (const fn of functions) {
            if (this.functions.has(fn.name)) throw new HookCompileError(`duplicate function '${fn.name}'`, fn.loc, 'duplicate_function');
            this.functions.set(fn.name, fn);
        }
        this.entryName = opts.entry;
        if (!this.entryName) throw new HookCompileError('missing hook entry function name');
        if (!this.functions.has(this.entryName)) {
            throw new HookCompileError(`entry function '${this.entryName}' not found`, null, 'missing_entry');
        }
        this.capabilities = opts.capabilities || [];
        this.instrs = [];
        this.nextSlot = 0;
        this.inlineStack = [];
        this.loopReadonly = new Set();
        this.currentFn = this.entryName;
    }
    emit(op, operand = 0, imm = 0, loc = null) {
        const def = ir.OP_BY_NAME.get(op);
        if (!def) throw new HookCompileError(`internal: unknown op ${op}`, loc);
        if (this.instrs.length >= ir.MAX_STEP_LIMIT) {
            throw new HookCompileError(`program exceeds step limit ${ir.MAX_STEP_LIMIT}`, loc, 'step_limit');
        }
        const idx = this.instrs.length;
        this.instrs.push({ op, operand: operand >>> 0, imm, _loc: loc, _patch: null });
        return idx;
    }
    patchJump(idx, target) {
        this.instrs[idx].operand = target >>> 0;
    }
    allocSlot() { return this.nextSlot++; }
    childScope(scope) {
        return { vars: new Map(scope.vars), globals: new Map(scope.globals) };
    }
    lookupVar(scope, name) {
        const v = scope.vars.get(name);
        if (!v) return null;
        return v;
    }
    resolveGlobalKind(scope, name) {
        if (scope.globals.has(name)) return scope.globals.get(name);
        if (GLOBAL_TYPES[name]) return GLOBAL_TYPES[name];
        return null;
    }
    dottedPath(expr) {
        if (expr.type === 'Identifier') return expr.name;
        if (expr.type === 'Member') {
            const base = this.dottedPath(expr.object);
            return base ? `${base}.${expr.property}` : null;
        }
        return null;
    }
    canonicalPath(expr, scope) {
        const raw = this.dottedPath(expr);
        if (!raw) return null;
        const parts = raw.split('.');
        const kind = this.resolveGlobalKind(scope, parts[0]);
        const root = { CTX: 'ctx', RIG: 'rig', POSE: 'pose', GEO: 'g', API: 'api', COAT: 'coat' }[kind] || parts[0];
        const baseVar = this.lookupVar(scope, parts[0]);
        if (baseVar) {
            // Local vector expressions use `.x/.y/.z` and are not global paths.
            const rootName = parts[0];
            return [rootName, ...parts.slice(1)].join('.');
        }
        return [root, ...parts.slice(1)].join('.');
    }
    loc(node) { return node && node.loc ? node.loc : null; }
    fail(message, node, code = 'type_error') {
        throw new HookCompileError(message, this.loc(node), code);
    }
    requireType(got, want, node, what = 'expression') {
        const ok = Array.isArray(want) ? want.includes(got) : got === want;
        if (!ok) this.fail(`${what}: expected ${Array.isArray(want) ? want.join('/') : want}, got ${got}`, node);
        return got;
    }
    emitArgs(args, expected, scope) {
        if (args.length !== expected.length) {
            this.fail(`arity mismatch: expected ${expected.length} args, got ${args.length}`, args[0] || null);
        }
        for (let i = 0; i < args.length; i++) {
            const t = this.compileExpr(args[i], scope);
            this.requireType(t, expected[i], args[i], 'argument');
        }
    }
    compileCond(expr, scope) {
        const t = this.compileExpr(expr, scope);
        if (t === 'B') return;
        if (t === 'N') {
            this.emit('PUSH_NUM', 0, 0, this.loc(expr));
            this.emit('NE', 0, 0, this.loc(expr));
            return;
        }
        this.fail(`condition must be bool/number, got ${t}`, expr);
    }
    compileExpr(node, scope) {
        switch (node.type) {
            case 'Number':
                this.emit('PUSH_NUM', 0, node.value, node.loc);
                return 'N';
            case 'Bool':
                this.emit('PUSH_BOOL', node.value ? 1 : 0, 0, node.loc);
                return 'B';
            case 'String':
                if (!ir.HEX_COLOR_RE.test(node.value)) {
                    this.fail(`unsupported string literal '${node.value}' (only #RRGGBB / #RRGGBBAA colors are allowed)`, node, 'unsupported_syntax');
                }
                this.emit('PUSH_RGBA', ir.rgbaFromHex(node.value), 0, node.loc);
                return 'C';
            case 'Identifier': {
                const v = this.lookupVar(scope, node.name);
                if (v) { this.emit('LOAD_LOCAL', v.slot, 0, node.loc); return v.type; }
                const kind = this.resolveGlobalKind(scope, node.name);
                if (kind) this.fail(`object '${node.name}' cannot be used as a scalar value`, node);
                this.fail(`unknown identifier '${node.name}'`, node);
                break;
            }
            case 'Unary': {
                const t = this.compileExpr(node.arg, scope);
                if (node.op === '!') {
                    this.requireType(t, 'B', node.arg);
                    this.emit('NOT', 0, 0, node.loc);
                    return 'B';
                }
                this.requireType(t, 'N', node.arg);
                if (node.op === '-') this.emit('NEG', 0, 0, node.loc);
                return 'N';
            }
            case 'Binary': {
                if (COMPARE_OPS.has(node.op)) {
                    const lt = this.compileExpr(node.left, scope);
                    this.requireType(lt, 'N', node.left);
                    const rt = this.compileExpr(node.right, scope);
                    this.requireType(rt, 'N', node.right);
                    this.emit(BINARY_OPS[node.op], 0, 0, node.loc);
                    return 'B';
                }
                const lt = this.compileExpr(node.left, scope);
                this.requireType(lt, 'N', node.left);
                const rt = this.compileExpr(node.right, scope);
                this.requireType(rt, 'N', node.right);
                this.emit(BINARY_OPS[node.op], 0, 0, node.loc);
                return 'N';
            }
            case 'Logical': {
                const tmp = this.allocSlot();
                this.compileCond(node.left, scope);
                const jump1 = this.emit(node.op === '&&' ? 'JZ' : 'JNZ', 0, 0, node.loc);
                this.compileCond(node.right, scope);
                this.emit('STORE_LOCAL', tmp, 0, node.loc);
                const jumpEnd = this.emit('JMP', 0, 0, node.loc);
                this.patchJump(jump1, this.instrs.length);
                this.emit('PUSH_BOOL', node.op === '&&' ? 0 : 1, 0, node.loc);
                this.emit('STORE_LOCAL', tmp, 0, node.loc);
                this.patchJump(jumpEnd, this.instrs.length);
                this.emit('LOAD_LOCAL', tmp, 0, node.loc);
                return 'B';
            }
            case 'Ternary': {
                const tmp = this.allocSlot();
                const tmpType = { t: null };
                this.compileCond(node.test, scope);
                const jElse = this.emit('JZ', 0, 0, node.loc);
                const ct = this.compileExpr(node.cons, scope);
                tmpType.t = ct;
                this.emit('STORE_LOCAL', tmp, 0, node.loc);
                const jEnd = this.emit('JMP', 0, 0, node.loc);
                this.patchJump(jElse, this.instrs.length);
                const et = this.compileExpr(node.alt, scope);
                if (et !== ct) this.fail(`ternary branch types differ (${ct} vs ${et})`, node);
                this.emit('STORE_LOCAL', tmp, 0, this.loc(node));
                this.patchJump(jEnd, this.instrs.length);
                this.emit('LOAD_LOCAL', tmp, 0, node.loc);
                return ct;
            }
            case 'Member': {
                const base = this.dottedPath(node.object);
                if (base && !this.lookupVar(scope, base)) {
                    const path = this.canonicalPath(node, scope);
                    const alias = INPUT_ALIASES[path] || path;
                    const fld = ir.INPUT_FIELDS[alias];
                    if (fld) {
                        this.emit('LOAD_INPUT', fld.id, 0, node.loc);
                        return fld.type;
                    }
                }
                if (node.object) {
                    // p.x / point.depth / g.project(...).depth on vector-valued expressions
                    const objType = this.compileExpr(node.object, scope);
                    if (objType !== 'V') this.fail(`property '${node.property}' requires a vector, got ${objType}`, node);
                    if (node.property === 'x') this.emit('VEC_X', 0, 0, node.loc);
                    else if (node.property === 'y') this.emit('VEC_Y', 0, 0, node.loc);
                    else if (node.property === 'z' || node.property === 'depth') this.emit('VEC_Z', 0, 0, node.loc);
                    else this.fail(`unknown vector property '${node.property}'`, node, 'unknown_field');
                    return 'N';
                }
                this.fail('unsupported member access', node, 'unknown_field');
                break;
            }
            case 'Call':
                return this.compileCall(node, scope);
            default:
                this.fail(`unsupported expression node ${node.type}`, node, 'unsupported_syntax');
        }
        throw new Error('unreachable');
    }
    compileCall(node, scope) {
        if (node.callee.type === 'Identifier') {
            const name = node.callee.name;
            if (name === 'out') {
                if (node.args.length !== 2 || node.args[0].type !== 'String') {
                    this.fail('out() expects (outputFieldName, value)', node, 'unsupported_syntax');
                }
                const fld = ir.OUTPUT_FIELDS[node.args[0].value];
                if (!fld) this.fail(`unknown output field '${node.args[0].value}'`, node, 'unknown_field');
                const t = this.compileExpr(node.args[1], scope);
                this.requireType(t, fld.type, node.args[1], 'output value');
                this.emit('OUTPUT', fld.id, 0, node.loc);
                return 'VOID';
            }
            if (name === 'cap') {
                if (node.args.length !== 1 || node.args[0].type !== 'String') this.fail('cap() expects a single string literal capability id', node, 'unsupported_syntax');
                const id = node.args[0].value;
                const idx = this.capabilities.indexOf(id);
                if (idx < 0) this.fail(`capability '${id}' is not registered`, node, 'unregistered_capability');
                this.emit('CALL_CAP', idx, 0, node.loc);
                return 'VOID';
            }
            const fn = this.functions.get(name);
            if (!fn) this.fail(`unknown function '${name}'`, node, 'unknown_function');
            return this.inlineFunction(fn, node, scope);
        }
        if (node.callee.type === 'Member') {
            const path = this.canonicalPath(node.callee, scope);
            if (!path) this.fail('unsupported call target', node, 'unsupported_syntax');
            const parts = path.split('.');
            const root = parts[0];
            const rootKind = this.lookupVar(scope, parts[0])?.type || this.resolveGlobalKind(scope, parts[0]);
            if (parts.length === 2 && rootKind === 'G' && parts[1] === 'addColorStop') {
                if (node.args.length !== 2) this.fail('addColorStop expects 2 arguments', node);
                const v = this.lookupVar(scope, parts[0]);
                this.emit('LOAD_LOCAL', v.slot, 0, node.loc);
                const t = this.compileExpr(node.args[0], scope);
                this.requireType(t, 'N', node.args[0], 'color stop offset');
                const ct = this.compileExpr(node.args[1], scope);
                this.requireType(ct, 'C', node.args[1], 'color stop color');
                this.emitDraw('GRAD_ADD_STOP', node.loc);
                return 'VOID';
            }
            if (root === 'Math' && parts.length === 2 && MATH_OPS[parts[1]]) {
                const [op, arity] = MATH_OPS[parts[1]];
                const expected = Array(arity).fill('N');
                this.emitArgs(node.args, expected, scope);
                this.emit(op, 0, 0, node.loc);
                return 'N';
            }
            if (root === 'g' && parts.length === 2 && GEO_CALLS[parts[1]]) {
                const [op, args, ret] = GEO_CALLS[parts[1]];
                this.emitArgs(node.args, args, scope);
                this.emit(op, 0, 0, node.loc);
                return ret;
            }
            if (root === 'ctx' && parts.length === 2 && DRAW_CALLS[parts[1]]) {
                const [sub, args, ret] = DRAW_CALLS[parts[1]];
                this.emitArgs(node.args, args, scope);
                this.emitDraw(sub, node.loc);
                return ret || 'VOID';
            }
            this.fail(`unsupported call '${path}'`, node, 'unknown_function');
        }
        this.fail('unsupported call expression', node, 'unsupported_syntax');
    }
    emitDraw(sub, loc) {
        const def = ir.DRAW_BY_NAME.get(sub);
        if (!def) throw new HookCompileError(`internal: unknown draw sub-op ${sub}`, loc);
        this.emit('DRAW', def.code, 0, loc);
    }
    inlineFunction(fn, callNode, callerScope) {
        if (this.inlineStack.includes(fn.name)) {
            this.fail(`recursive helper call '${fn.name}' is not allowed`, callNode, 'recursion');
        }
        if (callNode.args.length !== fn.params.length) {
            this.fail(`helper '${fn.name}' expects ${fn.params.length} args, got ${callNode.args.length}`, callNode);
        }
        if (this.inlineStack.length >= 16) this.fail('helper inline depth exceeds 16', callNode, 'step_limit');
        const calleeScope = { vars: new Map(), globals: new Map() };
        const valueSlots = [];
        for (let i = 0; i < fn.params.length; i++) {
            const pname = fn.params[i];
            const arg = callNode.args[i];
            if (arg.type === 'Identifier') {
                const kind = this.resolveGlobalKind(callerScope, arg.name);
                if (kind) { calleeScope.globals.set(pname, kind); continue; }
            }
            const t = this.compileExpr(arg, callerScope);
            if (!VALUE_TYPES.has(t)) this.fail(`argument type ${t} cannot be passed by value`, arg);
            const slot = this.allocSlot();
            calleeScope.vars.set(pname, { slot, type: t });
            valueSlots.push(slot);
        }
        // Stored values are on stack in argument order; pop into slots in reverse.
        for (let i = valueSlots.length - 1; i >= 0; i--) this.emit('STORE_LOCAL', valueSlots[i], 0, callNode.loc);
        this.inlineStack.push(fn.name);
        const prevFn = this.currentFn;
        this.currentFn = fn.name;
        const retCtx = { jumps: [], resultSlot: null, resultType: null, sawValue: false, sawVoid: false };
        this.compileBlock(fn.body, calleeScope, retCtx);
        const endPc = this.instrs.length;
        for (const j of retCtx.jumps) this.patchJump(j, endPc);
        this.currentFn = prevFn;
        this.inlineStack.pop();
        if (retCtx.sawValue && retCtx.sawVoid) {
            this.fail(`helper '${fn.name}' mixes value and void returns`, callNode, 'type_error');
        }
        if (retCtx.resultType) {
            this.emit('LOAD_LOCAL', retCtx.resultSlot, 0, callNode.loc);
            return retCtx.resultType;
        }
        return 'VOID';
    }
    compileBlock(block, scope, retCtx = null) {
        const child = this.childScope(scope);
        for (const st of block.body) this.compileStmt(st, child, retCtx);
    }
    compileStmt(node, scope, retCtx) {
        switch (node.type) {
            case 'Block':
                this.compileBlock(node, scope, retCtx); return;
            case 'Empty': return;
            case 'VarDecl': {
                if (scope.vars.has(node.name)) this.fail(`duplicate local '${node.name}'`, node);
                const t = this.compileExpr(node.init, scope);
                if (!VALUE_TYPES.has(t)) this.fail(`cannot store type ${t} in a local`, node);
                const slot = this.allocSlot();
                scope.vars.set(node.name, { slot, type: t });
                this.emit('STORE_LOCAL', slot, 0, node.loc);
                return;
            }
            case 'Return': {
                if (node.value) {
                    if (this.currentFn === this.entryName) {
                        this.fail('entry hook return value is not supported; use OUTPUT/draw/capability ops', node, 'unsupported_syntax');
                    }
                    if (!retCtx) this.fail('return outside helper', node);
                    const t = this.compileExpr(node.value, scope);
                    if (!VALUE_TYPES.has(t)) this.fail(`cannot return type ${t}`, node, 'type_error');
                    if (retCtx.resultType && retCtx.resultType !== t) {
                        this.fail(`inconsistent return types ${retCtx.resultType} vs ${t}`, node, 'type_error');
                    }
                    if (retCtx.resultSlot === null) retCtx.resultSlot = this.allocSlot();
                    retCtx.resultType = t;
                    retCtx.sawValue = true;
                    this.emit('STORE_LOCAL', retCtx.resultSlot, 0, node.loc);
                    const j = this.emit('JMP', 0, 0, node.loc);
                    retCtx.jumps.push(j);
                    return;
                }
                if (this.currentFn === this.entryName) {
                    this.emit('RETURN_VOID', 0, 0, node.loc);
                } else {
                    if (!retCtx) this.fail('return outside helper', node);
                    retCtx.sawVoid = true;
                    const j = this.emit('JMP', 0, 0, node.loc);
                    retCtx.jumps.push(j);
                }
                return;
            }
            case 'If': {
                this.compileCond(node.test, scope);
                const jElse = this.emit('JZ', 0, 0, node.loc);
                this.compileStmt(node.cons, scope, retCtx);
                const jEnd = this.emit('JMP', 0, 0, node.loc);
                this.patchJump(jElse, this.instrs.length);
                if (node.alt) this.compileStmt(node.alt, scope, retCtx);
                this.patchJump(jEnd, this.instrs.length);
                return;
            }
            case 'For': return this.compileFor(node, scope, retCtx);
            case 'Update': {
                const v = this.lookupVar(scope, node.name);
                if (!v) this.fail(`unknown variable '${node.name}'`, node);
                if (v.type !== 'N') this.fail('++/-- requires a number local', node);
                if (this.loopReadonly.has(node.name)) this.fail(`loop variable '${node.name}' is read-only`, node);
                this.emit('LOAD_LOCAL', v.slot, 0, node.loc);
                this.emit('PUSH_NUM', 0, 1, node.loc);
                this.emit(node.op === '++' ? 'ADD' : 'SUB', 0, 0, node.loc);
                this.emit('STORE_LOCAL', v.slot, 0, node.loc);
                return;
            }
            case 'Assign': return this.compileAssign(node, scope);
            case 'ExprStmt': {
                const t = this.compileExpr(node.expr, scope);
                if (t !== 'VOID') {
                    const tmp = this.allocSlot();
                    this.emit('STORE_LOCAL', tmp, 0, node.loc);
                }
                return;
            }
            default:
                this.fail(`unsupported statement ${node.type}`, node, 'unsupported_syntax');
        }
    }
    evalConst(node) {
        if (!node) return null;
        if (node.type === 'Number') return node.value;
        if (node.type === 'Unary') {
            const v = this.evalConst(node.arg);
            if (v === null) return null;
            if (node.op === '-') return -v;
            if (node.op === '+') return v;
            if (node.op === '!') return v ? 0 : 1;
            return null;
        }
        if (node.type === 'Binary') {
            const a = this.evalConst(node.left), b = this.evalConst(node.right);
            if (a === null || b === null) return null;
            switch (node.op) {
                case '+': return a + b; case '-': return a - b; case '*': return a * b;
                case '/': return b === 0 ? null : a / b; case '%': return b === 0 ? null : a % b;
                default: return null;
            }
        }
        return null;
    }
    compileFor(node, scope, retCtx) {
        const init = this.evalConst(node.init);
        if (init === null) this.fail('for-loop init must be a constant number', node, 'unbounded_loop');
        if (node.cond.type !== 'Binary' || node.cond.left.type !== 'Identifier' || node.cond.left.name !== node.name) {
            this.fail('for-loop condition must compare the induction variable to a constant bound', node, 'unbounded_loop');
        }
        if (!['<', '<='].includes(node.cond.op)) this.fail('for-loop condition must use < or <=', node, 'unbounded_loop');
        const bound = this.evalConst(node.cond.right);
        if (bound === null) this.fail('for-loop bound must be constant', node, 'unbounded_loop');
        let step = null;
        if (node.update.type === 'Update' && node.update.name === node.name) {
            step = node.update.op === '++' ? 1 : -1;
        } else if (node.update.type === 'Assign' && node.update.target.name === node.name) {
            const r = node.update.value;
            if (r.type === 'Binary' && r.op === '+' && r.left.type === 'Identifier' && r.left.name === node.name) {
                step = this.evalConst(r.right);
            } else if (r.type === 'Binary' && r.op === '-' && r.left.type === 'Identifier' && r.left.name === node.name) {
                const v = this.evalConst(r.right);
                step = v === null ? null : -v;
            }
        }
        if (step === null || step === 0) this.fail('for-loop update must be a constant non-zero step', node, 'unbounded_loop');
        let trips = 0;
        if (step > 0) {
            if (init >= bound && node.cond.op === '<') trips = 0;
            else if (init > bound && node.cond.op === '<=') trips = 0;
            else trips = node.cond.op === '<' ? Math.ceil((bound - init) / step) : Math.floor((bound - init) / step) + 1;
        } else {
            this.fail('negative for-loop step is not supported', node, 'unbounded_loop');
        }
        if (!(trips >= 0) || trips > 4096) this.fail(`loop trip count ${trips} exceeds unroll cap 4096`, node, 'step_limit');
        const loopScope = this.childScope(scope);
        const slot = this.allocSlot();
        loopScope.vars.set(node.name, { slot, type: 'N' });
        this.emit('PUSH_NUM', 0, init, node.loc);
        this.emit('STORE_LOCAL', slot, 0, node.loc);
        this.loopReadonly.add(node.name);
        for (let k = 0; k < trips; k++) {
            this.emit('PUSH_NUM', 0, init + k * step, node.loc);
            this.emit('STORE_LOCAL', slot, 0, node.loc);
            this.compileStmt(node.body, loopScope, retCtx);
        }
        this.loopReadonly.delete(node.name);
        if (this.instrs.length > ir.MAX_STEP_LIMIT) {
            this.fail(`unrolled loop exceeds instruction/step cap ${ir.MAX_STEP_LIMIT}`, node, 'step_limit');
        }
    }
    compileAssign(node, scope) {
        const target = node.target;
        if (target.type === 'Identifier') {
            const v = this.lookupVar(scope, target.name);
            if (!v) this.fail(`assignment to unknown variable '${target.name}'`, node);
            if (this.loopReadonly.has(target.name)) this.fail(`loop variable '${target.name}' is read-only`, node);
            const t = this.compileExpr(node.value, scope);
            if (t !== v.type) this.fail(`cannot assign ${t} to ${v.type} variable '${target.name}'`, node);
            this.emit('STORE_LOCAL', v.slot, 0, node.loc);
            return;
        }
        if (target.type !== 'Member') this.fail('invalid assignment target', node, 'unsupported_syntax');
        const path = this.canonicalPath(target, scope);
        if (!path) this.fail('invalid assignment target', node, 'unsupported_syntax');
        const t = this.compileExpr(node.value, scope);
        if (path === 'ctx.fillStyle') {
            if (t === 'C') this.emitDraw('SET_FILL_RGBA', node.loc);
            else if (t === 'G') this.emitDraw('SET_FILL_GRAD', node.loc);
            else this.fail(`ctx.fillStyle expects color or gradient, got ${t}`, node);
            return;
        }
        if (path === 'ctx.strokeStyle') {
            this.requireType(t, 'C', node, 'ctx.strokeStyle');
            this.emitDraw('SET_STROKE_RGBA', node.loc); return;
        }
        if (path === 'ctx.lineWidth') {
            this.requireType(t, 'N', node, 'ctx.lineWidth');
            this.emitDraw('SET_LINE_WIDTH', node.loc); return;
        }
        if (path === 'ctx.globalAlpha') {
            this.requireType(t, 'N', node, 'ctx.globalAlpha');
            this.emitDraw('SET_ALPHA', node.loc); return;
        }
        this.fail(`unsupported assignment target '${path}'`, node, 'unsupported_syntax');
    }
    compileEntry() {
        const fn = this.functions.get(this.entryName);
        const scope = { vars: new Map(), globals: new Map() };
        for (const p of fn.params) {
            if (!GLOBAL_TYPES[p]) {
                this.fail(`unsupported entry hook parameter '${p}' (allowed: ctx, rig, pose, g, coat)`, fn, 'unsupported_syntax');
            }
            scope.globals.set(p, GLOBAL_TYPES[p]);
        }
        // Entry hooks can use canonical names even if omitted from the signature (e.g. ctx).
        for (const g of GLOBALS) if (!scope.globals.has(g)) scope.globals.set(g, GLOBAL_TYPES[g]);
        this.inlineStack.push(this.entryName);
        this.compileBlock(fn.body, scope, null);
        if (this.instrs.length === 0 || this.instrs[this.instrs.length - 1].op !== 'RETURN_VOID') {
            this.emit('RETURN_VOID', 0, 0, fn.loc);
        }
        const instrs = this.instrs.map(({ op, operand, imm }) => ({ op, operand, imm }));
        return { instrs, sourceHash: null };
    }
}

function compileHookSource(source, opts) {
    const tokens = tokenize(source);
    const functions = new Parser(tokens).parseProgram();
    const compiler = new Compiler(functions, opts);
    const { instrs } = compiler.compileEntry();
    const buffer = ir.encodeProgram(instrs);
    const check = ir.validateProgramBuffer(buffer);
    if (!check.ok) {
        const err = new HookCompileError(`IR validation failed: ${check.errors.join('; ')}`, null, 'ir_invalid');
        err.program = buffer;
        throw err;
    }
    return {
        buffer,
        stepLimit: check.stepLimit,
        instructionCount: check.instructionCount,
        codeSize: buffer.length,
        sourceHash: crypto.createHash('sha256').update(String(source)).digest('hex'),
        functions: functions.map(f => f.name),
        disasm: ir.disassembleProgram(buffer, { capabilities: opts.capabilities || [] }),
    };
}

module.exports = { HookCompileError, tokenize, Parser, Compiler, compileHookSource };
