import { Cascader } from 'antd';
import { GAME_SERVER_REGIONS } from '@artzoo/domain';
import type { AriaAttributes, ReactNode } from 'react';
import home from '../home/home-preview.module.css';
import s from './profile-editor.module.css';

const regions = GAME_SERVER_REGIONS.map(({ region, servers }) => ({
  value: region,
  label: region,
  children: servers.map((server) => ({ value: server, label: server }))
}));

export default function ServerPicker({
  onChange,
  ...props
}: AriaAttributes & {
  id: string;
  value: string[];
  placement?: 'topLeft' | 'bottomRight';
  prefix?: ReactNode;
  placeholder?: string;
  onChange(value: string[]): void;
}) {
  return (
    <Cascader
      {...props}
      popupMatchSelectWidth
      popupAlign={{ overflow: { adjustX: true, adjustY: true, shiftX: true, shiftY: true } }}
      styles={{ popup: { root: { minWidth: 'min(25rem, 100vw - 4rem)' } } }}
      classNames={{ popup: { root: [home.previewDialog, s.serverMenu].join(' ') } }}
      options={regions}
      allowClear={false}
      displayRender={(labels) => labels.join(' · ')}
      showSearch={{
        filter: (text, path) => path.some((option) => String(option.label).includes(text.trim())),
        render: (_, path) => path.map((o) => o.label).join(' · ')
      }}
      notFoundContent="未找到匹配的服务器"
      onChange={(values) => onChange(values.map(String))}
    />
  );
}
