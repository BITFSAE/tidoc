import { createStaticVNode, defineComponent } from 'vue';

export default defineComponent({
  name: 'HtmlFragment',
  props: {
    html: {
      type: String,
      required: true,
    },
  },
  setup(props) {
    return () => (props.html && props.html.trim() ? createStaticVNode(props.html, 0) : null);
  },
});
