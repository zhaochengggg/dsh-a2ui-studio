import React, { useState } from 'react';
import { Button, Icon } from '../shared/ui.tsx';

export function Editor({ data, onSave, onCancel, busy }) {
  const [form, setForm] = useState(() => ({
    name: data?.machine.name ?? '',
    purpose: data?.machine.purpose ?? '',
    aliases: (data?.machine.aliases ?? []).join(', '),
    connections: data?.machine.connections ?? [],
    defaultConnection: data?.machine.defaultConnection ?? '',
    notes: data?.notes ?? '',
    message: '',
  }));
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const conn = (i, k, v) =>
    set(
      'connections',
      form.connections.map((c, j) => (i === j ? { ...c, [k]: v } : c)),
    );
  return (
    <form
      className="mm-editor"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          machine: {
            name: form.name,
            purpose: form.purpose,
            aliases: form.aliases
              .split(/[,，]/)
              .map((x) => x.trim())
              .filter(Boolean),
            connections: form.connections,
            ...(form.connections.length
              ? { defaultConnection: form.defaultConnection || form.connections[0].id }
              : {}),
          },
          notes: form.notes,
          ...(form.message.trim() ? { message: form.message } : {}),
        });
      }}
    >
      <div className="mm-section-title">{data ? '编辑档案' : '添加计算机'}</div>
      <div className="mm-two">
        <label>
          名称
          <input
            data-mgmt-field=""
            required
            maxLength={120}
            value={form.name}
            onChange={(e) => set('name', e.target.value)}
            placeholder="例如：V100 服务器"
          />
        </label>
        <label>
          别名
          <input
            data-mgmt-field=""
            value={form.aliases}
            onChange={(e) => set('aliases', e.target.value)}
            placeholder="多个别名用逗号分隔"
          />
        </label>
      </div>
      <label>
        用途
        <input
          data-mgmt-field=""
          value={form.purpose}
          onChange={(e) => set('purpose', e.target.value)}
          placeholder="这台计算机主要用来做什么"
        />
      </label>
      <div className="mm-section-head">
        <h3>SSH 连接</h3>
        <Button
          type="button"
          onClick={() =>
            set('connections', [
              ...form.connections,
              {
                id: `ssh-${Date.now().toString(36)}`,
                host: '',
                port: 22,
                user: 'root',
                identityFile: '',
                fingerprint: '',
                label: '',
              },
            ])
          }
        >
          <Icon name="plus" size={14} />
          添加连接
        </Button>
      </div>
      {form.connections.length === 0 && <p className="mm-muted">可以先添加计算机，稍后补充连接。</p>}
      {form.connections.map((c, i) => (
        <fieldset key={c.id}>
          <legend>{c.label || `连接 ${i + 1}`}</legend>
          <div className="mm-two">
            <label>
              地址
              <input
                data-mgmt-field=""
                required
                value={c.host}
                onChange={(e) => conn(i, 'host', e.target.value)}
                placeholder="IP 或主机名"
              />
            </label>
            <label>
              用户
              <input
                data-mgmt-field=""
                required
                value={c.user}
                onChange={(e) => conn(i, 'user', e.target.value)}
              />
            </label>
          </div>
          <div className="mm-two">
            <label>
              端口
              <input
                data-mgmt-field=""
                type="number"
                min="1"
                max="65535"
                required
                value={c.port}
                onChange={(e) => conn(i, 'port', Number(e.target.value))}
              />
            </label>
            <label>
              连接说明
              <input
                data-mgmt-field=""
                value={c.label || ''}
                onChange={(e) => conn(i, 'label', e.target.value)}
                placeholder="例如：局域网"
              />
            </label>
          </div>
          <details>
            <summary>认证与主机身份</summary>
            <label>
              密钥路径
              <input
                data-mgmt-field=""
                value={c.identityFile || ''}
                onChange={(e) => conn(i, 'identityFile', e.target.value)}
                placeholder="私钥绝对路径（不填入密钥内容）"
              />
            </label>
            <label>
              可信主机指纹
              <input
                data-mgmt-field=""
                value={c.fingerprint || ''}
                onChange={(e) => conn(i, 'fingerprint', e.target.value)}
                placeholder="SHA256:…"
              />
            </label>
            <p className="mm-muted">未填写指纹也可保存；连接前需核验并登记主机指纹。</p>
          </details>
          <div className="mm-row">
            <label className="mm-radio">
              <input
                data-mgmt-field=""
                type="radio"
                name="default"
                checked={(form.defaultConnection || form.connections[0]?.id) === c.id}
                onChange={() => set('defaultConnection', c.id)}
              />
              默认连接
            </label>
            <Button
              data-variant="quiet"
              className="mm-link"
              type="button"
              onClick={() => {
                set(
                  'connections',
                  form.connections.filter((_, j) => j !== i),
                );
                if (form.defaultConnection === c.id) set('defaultConnection', '');
              }}
            >
              移除此连接
            </Button>
          </div>
        </fieldset>
      ))}
      <label>
        当前说明
        <textarea
          data-mgmt-field=""
          rows={7}
          value={form.notes}
          onChange={(e) => set('notes', e.target.value)}
          placeholder="值得下次记住的事实、注意事项、已知问题。支持 Markdown 文本。"
        />
      </label>
      {data && (
        <label>
          变更说明（可选）
          <input
            data-mgmt-field=""
            value={form.message}
            onChange={(e) => set('message', e.target.value)}
            placeholder="只记录有意义的变化"
          />
        </label>
      )}
      <div className="mm-actions">
        <Button type="button" disabled={busy} onClick={onCancel}>
          取消
        </Button>
        <Button data-variant="primary" disabled={busy} type="submit">
          {busy ? '保存中…' : '保存档案'}
        </Button>
      </div>
    </form>
  );
}
