#!/usr/bin/env node
// ===== RoboMo MCP Server（stdio）=====
// 物理理解层的 agent 接入层：GPT-6/Codex、Claude 等 MCP 客户端
// 通过本 server 调用 RoboMo 的 PhysicsIR / 逆动力学 / 抓取质量 / 语义推断 / 四级质检 / 双导出
// 协议：MCP over stdio（换行分隔 JSON-RPC 2.0）；日志只走 stderr，stdout 专用于协议

import * as readline from 'node:readline';
import { createState } from './state';
import { TOOLS, getTool } from './tools';

const SERVER_NAME = 'robomo-mcp';
const SERVER_VERSION = '0.1.0';
const PROTOCOL_VERSION = '2024-11-05';

const state = createState();
const rl = readline.createInterface({ input: process.stdin, terminal: false });

function send(msg: any): void {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function reply(id: any, result: any): void {
  send({ jsonrpc: '2.0', id, result });
}

function replyError(id: any, code: number, message: string): void {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

function log(...args: any[]): void {
  process.stderr.write(`[${SERVER_NAME}] ${args.join(' ')}\n`);
}

async function handleMessage(msg: any): Promise<void> {
  // 通知（无 id）不响应
  if (msg.id === undefined || msg.id === null) return;

  const { id, method, params } = msg;

  try {
    switch (method) {
      case 'initialize':
        reply(id, {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        });
        break;

      case 'ping':
        reply(id, {});
        break;

      case 'tools/list':
        reply(id, {
          tools: TOOLS.map(t => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
          })),
        });
        break;

      case 'tools/call': {
        const name = params?.name;
        const args = params?.arguments ?? {};
        const tool = getTool(name);
        if (!tool) {
          reply(id, {
            content: [{ type: 'text', text: `未知工具：${name}` }],
            isError: true,
          });
          break;
        }
        try {
          const result = await tool.handler(args, state);
          reply(id, {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            isError: false,
          });
        } catch (err: any) {
          reply(id, {
            content: [{ type: 'text', text: `工具 ${name} 执行失败：${err?.message ?? String(err)}` }],
            isError: true,
          });
        }
        break;
      }

      case 'shutdown':
        reply(id, null);
        process.exit(0);
        break;

      default:
        replyError(id, -32601, `Method not found: ${method}`);
    }
  } catch (err: any) {
    replyError(id, -32603, `Internal error: ${err?.message ?? String(err)}`);
  }
}

rl.on('line', (line) => {
  const text = line.trim();
  if (!text) return;
  let msg: any;
  try {
    msg = JSON.parse(text);
  } catch {
    log('忽略无法解析的行：', text.slice(0, 80));
    return;
  }
  handleMessage(msg).catch((e) => log('消息处理异常：', e));
});

rl.on('close', () => {
  log('stdin 关闭，退出');
  process.exit(0);
});

log(`${SERVER_NAME} v${SERVER_VERSION} 已启动（stdio MCP，${TOOLS.length} 个工具）`);
