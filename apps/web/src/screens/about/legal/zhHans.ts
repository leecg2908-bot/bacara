// 审核前草案。只写应用实际做的事，不编造公司名称、联系方式、生效日期或法律承诺。
import type { LegalDocuments } from './types.ts'

export const zhHans: LegalDocuments = {
  terms: {
    status: 'draft',
    effectiveDate: null,
    sections: [
      { id: 'service', title: '1. 本应用做什么', paragraphs: ['这是一个由您自行输入百家乐结果、并整理成路单显示的记录工具。'] },
      { id: 'limits', title: '2. 不做什么', paragraphs: ['没有下注、支付或游戏功能。', '不预测下一局结果，也不鼓励下注。过去的结果不会影响下一局。'] },
      { id: 'records', title: '3. 记录的保存', paragraphs: ['记录保存在本设备的浏览器存储中。目前没有登录和设备间同步。', '清除网站数据或更换设备可能导致记录丢失。需要保留的记录请导出为文件。'] },
      { id: 'user', title: '4. 需要您确认的事项', paragraphs: ['您输入的记录是否与实际结果一致，由您确认。', '所在地区的法律以及您使用的其他服务的条款，由您确认。'] },
      { id: 'pending', title: '5. 尚未确定的事项', paragraphs: ['运营者信息、联系方式、使用年龄、责任范围、条款变更方式和生效日期将在法律审核后确定。'] },
    ],
  },
  privacy: {
    status: 'draft',
    effectiveDate: null,
    sections: [
      { id: 'data', title: '1. 保存哪些信息', paragraphs: ['靴记录：靴名称、各局结果与对子、记录时间、输入方式', '设置：语言、结果文字、振动、左手布局、快捷键等选择，以及确认首次说明的时间'] },
      { id: 'storage', title: '2. 保存在哪里', paragraphs: ['上述信息保存在本设备的浏览器存储中，不会发送到服务器。', '目前没有登录、账户和设备间同步。'] },
      { id: 'screen', title: '3. 屏幕图像', paragraphs: ['此版本没有屏幕识别功能。屏幕图像不会发送到服务器。'] },
      { id: 'export', title: '4. 导出文件', paragraphs: ['只有在您点按导出时，记录文件才会保存到本设备。保存的文件由您管理。'] },
      { id: 'delete', title: '5. 删除', paragraphs: ['可通过设置中的“删除设备记录”删除靴记录。语言和设置会保留。', '在浏览器中清除本网站的数据会同时删除设置。'] },
      { id: 'pending', title: '6. 尚未确定的事项', paragraphs: ['访问网址时托管服务器处理的信息、运营者信息、联系方式和生效日期将在发布前审核中确定。'] },
    ],
  },
}
