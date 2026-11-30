// Display name of a timetable block (shared by the Timetable tab and the printed timetable).
import { t } from './i18n.js';

export function blockName(b) {
  if (b.kind === 'quali') return b.round === 'LC' ? t('quali.roundName.LC') : `${t('stage.quali')} · ${t(`quali.roundName.${b.round}`)}`;
  if (b.kind === 'swiss') return `${t('stage.swiss')} · ${t('swiss.roundN', { n: b.round })}`;
  if (b.kind === 'ko') return t('timetable.ko', { n: b.size });
  return t(`timetable.block.${b.kind}`);
}
