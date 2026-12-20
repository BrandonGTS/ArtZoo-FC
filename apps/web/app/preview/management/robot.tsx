import { Switch } from 'antd';
import { usePreviewAccount } from '../profile/preview-account';
import { Chevron, Dialog, Records, SectionIcon, usePanel } from './controls';
import s from './management.module.css';

const templates = [
  {
    name: '活动开始提醒',
    icon: 'clock',
    hint: '活动开始前，提醒已报名的成员',
    pattern: '「{活动名称}」将于 {开始时间} 开始，请提前到{集合地点}集合。',
    example: '「部队合照」将于 20:00 开始，请提前到海雾村集合。'
  },
  {
    name: '活动取消通知',
    icon: 'calendar',
    hint: '发起人取消活动后，通知群内成员',
    pattern: '原定于 {开始时间} 举行的「{活动名称}」已取消。',
    example: '原定于周日 20:30 举行的「海钓之夜」已取消。'
  }
] as const;

export default function Robot() {
  const { management } = usePreviewAccount();
  const {
    selected: template,
    open: show,
    success,
    failure,
    contextHolder
  } = usePanel<(typeof templates)[number]>();
  return (
    <>
      {contextHolder}
      <div className={s.tools}>
        <h2>群设置</h2>
      </div>
      <Records label="群设置" items={management.groups}>
        {({ name, enabled }) => (
          <div key={name} className={s.row}>
            <SectionIcon name="members" />
            <span className={s.text}>
              <strong>{name}</strong>
              <span>群内活动消息</span>
            </span>
            <label className={s.line}>
              群通知
              <Switch
                aria-label="群通知"
                checked={enabled}
                onChange={async (value) => {
                  const problem = await management.notifyGroup(name, value);
                  if (problem) return failure(problem);
                  success(value ? '群通知已开启' : '群通知已关闭');
                }}
              />
            </label>
          </div>
        )}
      </Records>
      <div className={s.tools}>
        <h2>通知模板</h2>
      </div>
      <Records label="通知模板" items={[...templates]}>
        {(item) => (
          <button
            className={s.row}
            type="button"
            aria-haspopup="dialog"
            key={item.name}
            onClick={() => show(item)}
          >
            <SectionIcon name={item.icon} />
            <span className={s.text}>
              <strong>{item.name}</strong>
              <span>{item.hint}</span>
            </span>
            <Chevron />
          </button>
        )}
      </Records>
      {template && (
        <Dialog title={template.name} close={() => show(undefined)}>
          <section>
            <strong>通知模板</strong>
            <p>{template.pattern}</p>
          </section>
          <section className={s.note}>
            <strong>群消息预览</strong>
            <p>{template.example}</p>
          </section>
        </Dialog>
      )}
    </>
  );
}
