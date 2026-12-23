import React, { useState } from 'react';
import { BookOpen, Keyboard, ShieldCheck, X } from 'lucide-react';

interface ShortcutsModalProps {
  onClose: () => void;
}

const SHORTCUTS: Array<[string, string]> = [
  ['任意字母 / 数字 / 符号', '盲打逐字显形（自动跳过行首缩进）'],
  ['Tab', '按语义边界分段补全一小段（Copilot / Codex 手感）'],
  ['Shift + Tab', '一键采纳当前行剩余全部内容'],
  ['Backspace', '逐字退回幽灵态'],
  ['Enter', '当前行结束后进入下一行 / 下一个 Diff Hunk'],
  ['Esc', '切换 Ghost 盲打模式 ↔ Browse 普通只读浏览'],
  ['Alt + G / 右键菜单', '自定义盲打选中的代码行（或从当前行起切一小段）'],
  ['Ctrl + S', '假保存动画（消掉圆点，物理只读零磁盘写入）'],
  ['Ctrl + M / 点行号槽', '在当前行记录内存 Review 批注'],
  ['Ctrl + P', '快速搜索并打开仓库内文件'],
  ['Ctrl + O', '打开本地代码仓库文件夹（只读）'],
  ['Ctrl + B / Ctrl + J', '显示或隐藏侧边栏 / 流程图面板'],
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ onClose }) => {
  const [tab, setTab] = useState<'guide' | 'shortcuts'>('guide');

  return (
    <div className="note-popover-backdrop" onClick={onClose}>
      <div className="shortcuts-modal" onClick={(e) => e.stopPropagation()}>
        <div className="note-popover-header">
          <div className="note-popover-title">
            <ShieldCheck size={16} color="#4ec9b0" />
            <span>User VS Agent · 使用说明与快捷键</span>
          </div>
          <button className="icon-btn" onClick={onClose} title="Close">
            <X size={14} />
          </button>
        </div>

        <div className="help-tab-bar">
          <button
            className={`help-tab-btn ${tab === 'guide' ? 'active' : ''}`}
            onClick={() => setTab('guide')}
          >
            <BookOpen size={13} />
            <span>猫猫使用说明</span>
          </button>
          <button
            className={`help-tab-btn ${tab === 'shortcuts' ? 'active' : ''}`}
            onClick={() => setTab('shortcuts')}
          >
            <Keyboard size={13} />
            <span>快捷键速查</span>
          </button>
        </div>

        <div className="safety-callout">
          <strong>物理级只读保障：</strong> 仅暴露只读文件与 Git 查询接口（全量附带{' '}
          <code>--no-optional-locks</code>），不写磁盘、不锁目录，<code>Ctrl+S</code>{' '}
          仅为模拟保存动画，与后台并行写代码的 AI 零冲突。
        </div>

        {tab === 'guide' ? (
          <div className="help-guide-body">
            <div className="help-guide-item">
              <h4>1. 局部 Copilot 风格盲打</h4>
              <p>
                默认按函数体拆分为 ~10 行小段，前后代码保持正常彩色高亮；每次仅在当前行 + 最多 1
                行显示幽灵字（点工具栏 <code>2L / 1L</code> 可切换）。敲任意键逐字显形，
                <code>Tab</code> 分段补全语义短语，<code>Shift+Tab</code> 采纳整行，
                <code>Esc</code> 一键切完整只读浏览。
              </p>
            </div>
            <div className="help-guide-item">
              <h4>2. 自定义选择盲打代码段</h4>
              <p>
                拖选任意几行后按 <code>Alt+G</code>（或点工具栏高亮的{' '}
                <code>Ghost Lx-Ly</code> / 右键菜单），即可精准盲打选定片段；也可直接从工具栏下拉框选择任意函数块或
                Git Diff Hunk。
              </p>
            </div>
            <div className="help-guide-item">
              <h4>3. 双向流程图联动 & 半屏自适应</h4>
              <p>
                打开 <code>.c / .h / .cpp / .py</code> 自动生成可缩放拖拽的控制流图，也可切换到{' '}
                <strong>Repo Mermaid</strong> 联动仓库已有 <code>.mmd / .md</code> 图表。使用{' '}
                <code>Win + ← / →</code> 半屏贴靠时自动切换为上流程图/下代码布局，随时可手动拖动或切回左右分栏。
              </p>
            </div>
            <div className="help-guide-item">
              <h4>4. Git Diff 专项重敲 & 一键复制批注给 AI</h4>
              <p>
                点左侧 <strong>Source Control</strong> 图标查看未提交改动与近期 Commit，点击文件进入{' '}
                <strong>Diff Ghost</strong> 仅重敲改动行；审阅中按 <code>Ctrl+M</code>{' '}
                或点击行号槽记下批注，在 <strong>Review Notes</strong> 侧边栏一键复制结构化 Markdown 反馈发给 AI。
              </p>
            </div>
          </div>
        ) : (
          <div className="shortcuts-grid">
            {SHORTCUTS.map(([keys, desc]) => (
              <div key={keys} className="shortcut-row">
                <kbd className="shortcut-key">{keys}</kbd>
                <span className="shortcut-desc">{desc}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
