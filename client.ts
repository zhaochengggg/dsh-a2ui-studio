import {apply as machines} from './machines/client.jsx';
import {apply as apps} from './apps/src/client/index.ts';
import remote from './remote.ts';
import {mountStudioStyles} from './shared/styles.ts';
import {ComputerSettings, ComputerSettingsIcon, DesignModeSettings} from './shared/design-mode.tsx';
const namespace='machine-apps';
const section='machine-management';
export const inject=['remote','slots','sessions','conversation'];
export async function apply(ctx:any) {
  const unmount = mountStudioStyles();
  ctx.effect(()=>unmount,'machine-apps: studio styles');
  // Optional slot: a host without the plugin manager can still use the machine panel.
  ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
    name:'plugins.row.config', key:'dsh-control-studio#'+namespace,
  }, DesignModeSettings));
  // The modal and plugin manager share DSH's versioned form, including
  // write access and invalidations. Don't advertise a page without its owner.
  ctx.inject(['configForms'], (scope:any) => {
    const form=scope.configForms.get(namespace);
    scope.effect(() => scope.configForms.whileServed([namespace], () => {
      const removePage=scope.slots.inject('settings.section', () => scope.slots.register({
        name:'settings.section', id:section, order:22, label:'计算机',
        inject:()=>({hooks:{studioSettings:form}, mutate:form.mutate.bind(form)}),
      }, ComputerSettings));
      const removeIcon=scope.slots.inject('settings.section.icon', () => scope.slots.register({
        name:'settings.section.icon', id:section,
      }, ComputerSettingsIcon));
      return () => { removeIcon(); removePage(); };
    }), 'machine-apps: computer settings');
  });
  const dispose=await ctx.remote.$mount(remote);
  await machines(ctx,true);
  // Machine registration stays usable if the application extension fails to initialize.
  try {await apps(ctx,true);} catch(error) {
    console.error('[machine-apps] application module failed',error);
    ctx.slots.inject('machine.detail.apps',()=>ctx.slots.register({name:'machine.detail.apps',id:'apps-error'},()=>String('应用模块暂不可用，请检查服务日志。')));
  }
  return dispose;
}
