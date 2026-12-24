// 审核前草案。只写应用实际做的事，不编造公司名称、联系方式、生效日期或法律承诺。
import type { LegalDocuments, LegalSection } from './types.ts'

function numberSections(sections: readonly LegalSection[]): LegalSection[] {
  return sections.map((section, index) => ({ ...section, title: `${index + 1}. ${section.title}` }))
}

export function createZhHansLegal({ capture }: { capture: boolean }): LegalDocuments {
  return {
    terms: {
      status: 'draft',
      effectiveDate: null,
      sections: [
        {
          id: 'service',
          title: '1. 本应用做什么',
          paragraphs: [
            capture
              ? '这是一个记录百家乐结果并整理成路单显示的工具。结果由您输入，或从您选择的画面中读取。'
              : '这是一个记录您输入的百家乐结果并整理成路单显示的工具。',
          ],
        },
        { id: 'limits', title: '2. 不做什么', paragraphs: ['没有下注、支付或游戏功能。', '不预测下一局结果，也不鼓励下注。过去的结果不会影响下一局。'] },
        { id: 'records', title: '3. 记录的保存', paragraphs: ['记录保存在本设备的浏览器存储中。登录后，也会保存到服务器，以便在多台设备上查看。', '未登录时，清除网站数据或更换设备可能导致记录丢失。需要保留的记录请导出为文件。'] },
        {
          id: 'user',
          title: '4. 需要您确认的事项',
          paragraphs: [
            capture
              ? '您输入或从画面读取的记录是否与实际结果一致，由您确认。'
              : '您输入或从备份文件导入的记录是否与实际结果一致，由您确认。',
            '所在地区的法律以及您使用的其他服务的条款，由您确认。',
          ],
        },
        { id: 'pending', title: '5. 尚未确定的事项', paragraphs: ['运营者信息、联系方式、使用年龄、责任范围、条款变更方式和生效日期将在法律审核后确定。'] },
      ],
    },
    privacy: {
      status: 'draft',
      effectiveDate: null,
      sections: numberSections([
        {
          id: 'data',
          title: '保存哪些信息',
          paragraphs: [
            '靴记录：靴名称、各局结果与对子、记录时间、输入方式',
            '设置：语言、结果文字、振动、左手布局、快捷键等选择，以及确认首次说明的时间',
            ...(capture ? ['仅在使用自动识别时：画面类型、共享画面的尺寸、路单在画面中的位置以及保存时间'] : []),
            '仅在登录时：邮箱地址。登录验证码、用于保持登录的值，以及用于限制请求次数的邮箱和网络地址，均以哈希值而非原文保存。',
          ],
        },
        {
          id: 'storage',
          title: '保存在哪里',
          paragraphs: [
            '未登录时，上述信息只保存在本设备的应用或浏览器存储中，不会发送到服务器或操作系统的云备份。',
            capture
              ? '登录后，邮箱地址和靴记录也会保存到服务器。设置和路单位置不会发送到服务器。'
              : '登录后，邮箱地址和靴记录也会保存到服务器。设置不会发送到服务器。',
            '为了发送登录验证码，邮箱地址会提供给事务性邮件发送服务（Resend）。',
          ],
        },
        ...(capture
          ? [
              {
                id: 'screen',
                title: '屏幕图像',
                paragraphs: [
                  '开始自动识别并选择画面后，应用会读取该画面中的路单。不接收声音。',
                  '读取只在本设备上进行。画面图像不会保存，也不会发送到服务器，只把读取的结果保存为靴记录。',
                ],
              },
            ]
          : []),
        {
          id: 'export',
          title: '导出文件',
          paragraphs: ['只有在您点按导出时，记录文件才会保存到本设备；只有在您点按导入时，才会在本设备上读取您选择的备份文件。保存的文件由您管理。'],
        },
        {
          id: 'delete',
          title: '删除',
          paragraphs: [
            capture
              ? '可通过设置中的“删除设备记录”删除靴记录和已保存的路单位置。语言和设置会保留。'
              : '可通过设置中的“删除设备记录”删除本设备上的靴记录。语言和设置会保留。',
            '在浏览器中清除本网站的数据会同时删除设置。',
            '退出登录后，设备和服务器上的记录都会保留。可通过账户页面的“删除账户”删除账户和服务器上的靴记录。',
          ],
        },
        { id: 'pending', title: '尚未确定的事项', paragraphs: ['服务器上的保存期限、邮件发送服务、访问网址时托管服务器处理的信息、运营者信息、联系方式和生效日期将在发布前审核中确定。'] },
      ]),
    },
  }
}

export const zhHans: LegalDocuments = createZhHansLegal({ capture: true })
