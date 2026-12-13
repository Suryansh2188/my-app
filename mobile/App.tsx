import React, { useState } from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { AuthGate, useAuth } from './src/auth';
import { menuFor } from './src/menu';
import { FeedbackProvider, colors } from './src/ui';
import { Home } from './src/screens/home';
import { Student, Students } from './src/screens/students';
import { Attendance, Batches, Classes } from './src/screens/classes';
import { Fees, StudentFees } from './src/screens/fees';
import { Exam, Exams, Leave, Notices, Notifications } from './src/screens/community';
import { Belts, Expenses, Instructors, Parents, Profile, Reports, Settings, Users } from './src/screens/manage';

const Stack = createNativeStackNavigator();
const navigation = createNavigationContainerRef<any>();

const listScreens: Record<string, React.ComponentType<any>> = {
  Students, Classes, Batches, Fees, Notices, Exams, Leave, Instructors, Parents, Belts, Expenses, Reports, Users, Settings, Notifications, Profile,
};
const detailScreens: [string, string, React.ComponentType<any>][] = [
  ['Student', 'Student', Student], ['StudentFees', 'Fees', StudentFees], ['Attendance', 'Attendance', Attendance], ['Exam', 'Examination', Exam],
];

function Main() {
  const { user } = useAuth();
  const wide = useWindowDimensions().width >= 900; // sidebar layout for the desktop web portal
  const [current, setCurrent] = useState('Home');
  const menu = menuFor(user.role);
  const items = [{ name: 'Home', title: 'Dashboard', icon: '🏠' }, ...menu];

  return (
    <NavigationContainer ref={navigation} onStateChange={() => setCurrent(navigation.getCurrentRoute()?.name ?? 'Home')}>
      <View style={{ flex: 1, flexDirection: 'row' }}>
        {wide && (
          <ScrollView style={{ width: 220, flexGrow: 0, backgroundColor: '#18181b' }} contentContainerStyle={{ padding: 10 }}>
            <Text style={{ color: '#fff', fontSize: 17, fontWeight: '700', padding: 10 }}>🥋 Karate Academy</Text>
            {items.map((m) => (
              <Pressable key={m.name} accessibilityRole="link" onPress={() => navigation.reset({ index: m.name === 'Home' ? 0 : 1, routes: m.name === 'Home' ? [{ name: 'Home' }] : [{ name: 'Home' }, { name: m.name }] })}
                style={{ padding: 10, borderRadius: 8, backgroundColor: current === m.name ? colors.primary : 'transparent' }}>
                <Text style={{ color: '#fff' }}>{m.icon}  {m.title}</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
        <View style={{ flex: 1 }}>
          <Stack.Navigator screenOptions={{ headerStyle: { backgroundColor: colors.primary }, headerTintColor: '#fff' }}>
            <Stack.Screen name="Home" options={{ title: 'Dashboard' }}>{(props) => <Home {...props} wide={wide} />}</Stack.Screen>
            {menu.map((m) => <Stack.Screen key={m.name} name={m.name} component={listScreens[m.name]} options={{ title: m.title }} />)}
            {/* A student has no Students list, but can still open their own page. */}
            {detailScreens.map(([name, title, component]) => <Stack.Screen key={name} name={name} component={component} options={{ title }} />)}
          </Stack.Navigator>
        </View>
      </View>
    </NavigationContainer>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
        <FeedbackProvider>
          <AuthGate>
            <Main />
          </AuthGate>
        </FeedbackProvider>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
