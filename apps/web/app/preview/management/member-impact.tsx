import { useState } from 'react';
import { toBeijingPicker } from '@artzoo/domain';
import { ListPagination } from '../../../components/collection-controls';
import { impactPage, validImpact, type ImpactActivity, type MemberImpact } from './member-lifecycle';
import type { MemberAudit } from './members';
import s from './management.module.css';

function People({ hosted, row }: { hosted: boolean; row: ImpactActivity }) {
  const people = row.people;
  const label = hosted ? '报名者' : '发起者';
  if (!people.length) return <p>无需通知其他成员。</p>;
  const names = people.map((person) => person.name).join('、');
  if (people.length <= 6)
    return (
      <p>
        {label}　{names}
      </p>
    );
  return (
    <details>
      <summary>
        {label} · {people.length} 人
      </summary>
      <p>{names}</p>
    </details>
  );
}

function Activity({ row, hosted }: { row: ImpactActivity; hosted: boolean }) {
  const start = toBeijingPicker(row.startsAt).replace('T', ' ');
  const end = toBeijingPicker(row.endsAt).replace('T', ' ');
  return (
    <li className={s.note}>
      <strong>
        {hosted ? '取消活动' : '退出报名'} · {row.title}
      </strong>
      <p>
        {[
          row.scene === 'OFFLINE' ? '线下' : '游戏',
          row.periodNumber && '第 ' + row.periodNumber + ' 期',
          row.formed && '已成团',
          row.started ? '进行中' : '未开始',
          row.seatNumber && '席位 ' + row.seatNumber
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      <p>
        <time dateTime={row.startsAt}>{start}</time> 至{' '}
        <time dateTime={row.endsAt}>{start.slice(0, 10) === end.slice(0, 10) ? end.slice(11) : end}</time>
        （北京时间）
      </p>
      <People row={row} hosted={hosted} />
      {!hosted && row.formed && <p>空位由发起者协调，不开放自由补报。</p>}
      {row.reversed > 0 && <p>冲回未结缺席记点 {row.reversed} 点</p>}
    </li>
  );
}

export function MemberImpactDetails({
  impact,
  history = false
}: {
  impact: MemberImpact;
  history?: boolean;
}) {
  const [requested, go] = useState(1);
  const { page, totalPages, rows, total, reversed, first } = impactPage(impact, requested);
  if (impact.disabled)
    return (
      <p>
        恢复后需重新登录并重新绑定 QQ 群身份。原会话、已取消的活动和原报名不会恢复，可按当前规则重新报名。
      </p>
    );
  return (
    <section className={s.memberImpact} aria-label={history ? '当时影响' : '停用影响'}>
      <strong>
        退出 {impact.sessions} 个有效会话，影响其他成员 {impact.affected} 人
      </strong>
      {(!!impact.qqBindings || !!impact.qqCodes) && (
        <p>
          解除 {impact.qqBindings ?? 0} 个 QQ 群绑定，作废 {impact.qqCodes ?? 0}{' '}
          个未用密钥。恢复后需重新绑定。
        </p>
      )}
      <p>
        取消发起的活动 {impact.hosted.length} 场，退出在其他活动中的报名 {impact.joined.length}{' '}
        场。同一人只计一次。
      </p>
      {total > 0 && (
        <p>
          逐场通知相关成员，不公开停用原因。本次不新增记点，冲回未结缺席记点 {reversed} 点，其他历史记录不变。
        </p>
      )}
      {total > 0 && (
        <ol start={first + 1} className={s.impactRows}>
          {rows.map(({ activity, hosted }) => (
            <Activity key={activity.id} row={activity} hosted={hosted} />
          ))}
        </ol>
      )}
      <ListPagination
        numbered
        label={history ? '历史影响分页' : '停用影响分页'}
        page={page}
        totalPages={totalPages}
        onPageChange={go}
        getScrollContainer={(nav) => nav.closest<HTMLElement>('.ant-modal-body')}
      />
    </section>
  );
}

export function HistoricalImpact({ memberId, before }: { memberId: string; before: MemberAudit['before'] }) {
  const [open, show] = useState(false);
  const impact = before.impact;
  return (
    <details onToggle={(event) => show(event.currentTarget.open)}>
      <summary>查看当时影响</summary>
      {open &&
        (validImpact({ id: memberId, version: before.version, disabled: before.disabled }, impact) ? (
          <MemberImpactDetails impact={impact} history />
        ) : (
          <p>暂时无法核实当时影响。</p>
        ))}
    </details>
  );
}
